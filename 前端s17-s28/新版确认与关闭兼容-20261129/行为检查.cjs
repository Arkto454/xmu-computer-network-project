const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {harness,flush,respond,detail,root}=require('./页面检查辅助.cjs')
const cases=[],at='2026-11-29T10:00:00Z',payload='CED1.1.'+'a'.repeat(43)
const progress=(outcome='PENDING')=>({outcome,closesAt:at})
const pending=(extra={})=>({taskId:1,taskStatus:'PENDING_CONFIRMATION',completedAt:null,settlement:null,...progress(),...extra})
const completed=(extra={})=>pending({taskStatus:'COMPLETED',outcome:'COMPLETED',closesAt:null,completedAt:at,settlement:{amount:0.01,settledAt:at},...extra})
const owner=(extra={})=>detail({status:'PENDING_CONFIRMATION',...extra})
const api=h=>h.load(path.join(root,'services/index')).tasks
const setup=()=>{const h=harness();h.identity(1);return h}
async function check(name,fn){await fn();cases.push({name,status:'passed'});console.log('PASS',name)}
async function query(h,p,body,opts={}){const work=p.reload();await flush();respond(h.requests.at(-1),200,owner(opts));await flush();assert(h.requests.at(-1).url.endsWith('/confirmation'));if(body==='offline')h.requests.at(-1).fail({errMsg:'offline'});else respond(h.requests.at(-1),200,body);await work}
async function open(h,opts={},body=pending()){const p=h.page('scan-confirm',{taskId:'1'});h.setStack([p]);await flush();respond(h.requests.at(-1),200,owner(opts));await flush();if(opts.confirmation && opts.ownedByMe!==false){assert(h.requests.at(-1).url.endsWith('/confirmation'));respond(h.requests.at(-1),200,body);await flush()}return p}
const posts=h=>h.requests.filter(q=>q.method==='POST')
async function submit(h,p){p.startScan();h.effects.at(-1).success({scanType:'QR_CODE',result:payload});await flush();respond(h.requests.at(-1),200,owner());await flush();respond(h.requests.at(-1),200,{taskId:1,taskStatus:'PENDING_CONFIRMATION',title:'受控测试任务',rewardAmount:0.01,expiresAt:new Date(Date.now()+300000).toISOString()});await flush();respond(h.requests.at(-1),200,owner());await flush();assert(p.data.canConfirm);const work=p.confirmTask();h.effects.at(-1).success({confirm:true});await flush();respond(h.requests.at(-1),200,owner());await flush();assert(h.requests.at(-1).url.endsWith('/confirm'));return {work}}
;(async()=>{
 await check('202/PENDING识别受理，200旧版即时完成仍兼容',async()=>{
  for(const [status,body]of [[202,pending()],[200,completed({outcome:undefined})],[200,completed()]]){const h=setup(),w=api(h).confirmCompletion('1','1',payload);await flush();respond(h.requests.at(-1),status,body);const value=await w;assert.equal(value.outcome,status===202?'PENDING':'COMPLETED');h.dispose()}
 })
 await check('五类结果与空查询均可读取，查询仅GET且不带扫码内容',async()=>{
  for(const body of [null,pending(),completed(),pending({outcome:'TASK_CLOSED',taskStatus:'CLOSED'}),pending({outcome:'DELIVERY_PAUSED'}),pending({outcome:'CODE_EXPIRED'})]){const h=setup(),w=api(h).getConfirmation('1','1');await flush();const q=h.requests.at(-1);assert.equal(q.method,'GET');assert(!q.data);assert(!q.url.includes(payload));respond(q,200,body);const v=await w;assert.equal(v&&v.outcome,body&&body.outcome);h.dispose()}
 })
 await check('拒绝错误任务、未知结果、时间、结算及202/200错配',async()=>{
  for(const [status,body]of [[200,pending()],[202,completed()],[202,pending({taskId:2})],[202,pending({outcome:'UNKNOWN'})],[202,pending({closesAt:'bad'})],[202,pending({taskStatus:'COMPLETED'})],[202,pending({settlement:{amount:0.01,settledAt:at}})],[200,completed({settlement:{amount:-1,settledAt:at}})],[200,completed({completedAt:'2026-11-28T10:00:00Z'})]]){const h=setup(),w=api(h).confirmCompletion('1','1',payload),reject=assert.rejects(w);await flush();respond(h.requests.at(-1),status,body);await reject;h.dispose()}
 })
 await check('独立查询拒绝202及缺少outcome，匿名/错身份/坏编号不联网',async()=>{
  const h=harness();await assert.rejects(api(h).getConfirmation('1','1'));h.identity(1);await assert.rejects(api(h).getConfirmation('1','2'));await assert.rejects(api(h).getConfirmation('0','1'));assert.equal(h.requests.length,0);h.dispose()
  for(const [status,body]of [[202,pending()],[200,completed({outcome:undefined})]]){const h=setup(),w=api(h).getConfirmation('1','1'),r=assert.rejects(w);await flush();respond(h.requests.at(-1),status,body);await r;h.dispose()}
 })
 await check('失败确认记录在后来关闭后仍可解析，不误报结算',async()=>{
  const h=setup(),w=api(h).getConfirmation('1','1');await flush();respond(h.requests.at(-1),200,pending({outcome:'CODE_EXPIRED',taskStatus:'CLOSED'}));const v=await w;assert.equal(v.status,'已关闭');assert(!v.settlement);h.dispose()
 })
 await check('重新打开从详情发现待处理窗口，过去的窗口时间不自动完成',async()=>{
  const h=setup(),p=await open(h,{confirmation:progress()});assert(p.data.confirmationPending);assert(!p.data.completed&&!p.data.canScan&&!p.data.canConfirm);assert(p.data.message.includes('尚未完成'));const n=h.requests.length;p.startScan();await p.confirmTask();assert.equal(h.requests.length,n);assert.equal(posts(h).length,0);h.dispose()
 })
 await check('202受理后自动只查结果，连点不重复提交，不展示结算',async()=>{
  const h=setup(),p=await open(h),{work}=await submit(h,p);p.confirmTask();respond(h.requests.at(-1),202,pending());await flush();assert.equal(h.requests.at(-1).method,'GET');respond(h.requests.at(-1),200,owner({confirmation:progress()}));await flush();respond(h.requests.at(-1),200,pending());await work;assert(p.data.confirmationPending);assert(!p.data.completed&&!p.data.canConfirm&&!p.data.canScan);assert.equal(p.data.settlementText,'');assert.equal(p._payload,'');assert.equal(posts(h).filter(q=>q.url.endsWith('/confirm')).length,1);h.dispose()
 })
 await check('手动查询PENDING到COMPLETED，只GET且显示服务端模拟金额',async()=>{
  const h=setup(),p=await open(h,{confirmation:progress()});await query(h,p,completed(),{confirmation:progress()});assert(p.data.completed);assert.equal(p.data.settlementText,'0.01');assert(!p.data.canScan);assert.equal(posts(h).length,0);h.dispose()
 })
 await check('查询仍PENDING、空值、断网或金额不符均不开放重发',async()=>{
  for(const body of [pending(),null,'offline',completed({settlement:{amount:0.02,settledAt:at}})]){const h=setup(),p=await open(h,{confirmation:progress()});await query(h,p,body);assert(!p.data.completed&&!p.data.canScan&&!p.data.canConfirm);assert.equal(p.data.resultUnknown,body!==null&&body!=='offline'&&body.outcome==='PENDING'?false:true);assert.equal(posts(h).length,0);h.dispose()}
 })
 await check('处理窗口后关闭只读，不显示模拟结算；不重发确认',async()=>{
  for(const outcome of ['TASK_CLOSED','CODE_EXPIRED']){const h=setup(),p=await open(h,{confirmation:progress()});await query(h,p,pending({outcome,taskStatus:'CLOSED'}));assert.equal(p.data.task.status,'已关闭');assert(!p.data.completed&&!p.data.canScan);assert.equal(p.data.settlementText,'');assert(p.data.message.includes('已结束'));h.dispose()}
 })
 await check('过期结果允许重新扫码，审核仍暂停则保持只读，审核结束可恢复',async()=>{
  const h=setup(),p=await open(h,{confirmation:progress()});await query(h,p,pending({outcome:'CODE_EXPIRED'}));assert(p.data.canScan);assert(p.data.message.includes('已过期'));await query(h,p,pending({outcome:'DELIVERY_PAUSED'}),{cancellation:{status:'AWAITING_REVIEW',deliveryPaused:true}});assert(!p.data.canScan);await query(h,p,pending({outcome:'DELIVERY_PAUSED'}),{cancellation:{status:'REJECTED',deliveryPaused:false}});assert(p.data.canScan);assert.equal(posts(h).length,0);h.dispose()
 })
 await check('终态详情直接终止流程，不再依赖确认查询；旧版无提示不查新端点',async()=>{
  for(const extra of [{},{status:'COMPLETED',confirmation:progress('COMPLETED')},{status:'CLOSED',confirmation:progress('TASK_CLOSED')}]){const h=setup(),p=h.page('scan-confirm',{taskId:'1'});await flush();respond(h.requests.at(-1),200,owner(extra));await flush();assert.equal(h.requests.length,1);assert.equal(p.data.completed,extra.status==='COMPLETED');h.dispose()}
 })
 await check('查询401清当前会话，旧账号迟到结果不污染新账号',async()=>{
  for(const mode of ['401','switch','hide','unload']){const h=setup(),p=await open(h,{confirmation:progress()}),w=p.reload();await flush();respond(h.requests.at(-1),200,owner({confirmation:progress()}));await flush();const q=h.requests.at(-1);if(mode==='switch')h.identity(2);if(mode==='hide')p.onHide();if(mode==='unload')p.onUnload();const n=h.updates();respond(q,mode==='401'?401:200,mode==='401'?null:completed(),mode==='401'?'UNAUTHORIZED':'OK');await w;assert(!p.data.completed);if(mode==='401')assert(!h.session.snapshot().authenticated);if(mode==='switch')assert.equal(h.session.snapshot().userId,'2');if(['hide','unload'].includes(mode))assert.equal(h.updates(),n);if(mode!=='unload')h.dispose()}
 })
 await check('隐藏后回来重新GET，确认在途时换号丢弃回执与扫码内容',async()=>{
  const h=setup(),p=await open(h,{confirmation:progress()});p.onHide();p.onShow();await flush();respond(h.requests.at(-1),200,owner({confirmation:progress()}));await flush();respond(h.requests.at(-1),200,pending());await flush();assert(p.data.confirmationPending);h.dispose()
  const b=setup(),s=await open(b),{work}=await submit(b,s),q=b.requests.at(-1);b.identity(2);respond(q,202,pending());await work;assert(!s.data.completed&&!s.data.confirmationPending);assert.equal(s._payload,'');b.dispose()
 })
 await check('详情处理中文案明确查询进度，非发布者不能扫码或查询确认',async()=>{
  const h=setup(),p=h.page('task-detail',{taskId:'1'});await flush();respond(h.requests.at(-1),200,owner({confirmation:progress()}));await flush();assert(p.data.policy.message.includes('处理中'));assert.equal(posts(h).length,0);h.dispose()
  for(const extra of [{ownedByMe:false,acceptedByMe:true,publisherId:2},{ownedByMe:false,publisherId:2}]){const h=setup(),p=await open(h,{...extra,confirmation:progress()});assert(!p.data.canScan);assert.equal(h.requests.length,1);h.dispose()}
 })
 await check('管理员直接关闭原因时间来自详情，ADMIN_CLOSED不触发旧审核查询',async()=>{
  for(const runner of [false,true]){const h=setup(),p=h.page('task-detail',{taskId:'1'});await flush();respond(h.requests.at(-1),200,detail({status:'CLOSED',...(runner?{ownedByMe:false,acceptedByMe:true,publisherId:2}:{}),cancellation:{status:'ADMIN_CLOSED',deliveryPaused:false},closure:{adminId:99,reason:'管理员直接关闭测试',previousStatus:'PICKED_UP',closedAt:at}}));await flush();assert.equal(h.requests.length,1);assert.equal(p.data.task.closeReason,'管理员直接关闭测试');assert(p.data.task.closedAtText.includes('2026-11-29'));assert.equal(p.data.policy.actions.length,0);assert.equal(p.data.policy.contacts.length,0);assert(!JSON.stringify(p.data).includes('adminId'));h.dispose()}
 })
 await check('畸形直接关闭记录保留关闭只读，不退回旧审核或显示伪造原因',async()=>{
  for(const closure of [{reason:'',closedAt:at},{reason:'长'.repeat(501),closedAt:at},{reason:'原因',closedAt:'bad'}]){const h=setup(),p=h.page('task-detail',{taskId:'1'});await flush();respond(h.requests.at(-1),200,detail({status:'CLOSED',closure,cancellation:{status:'APPROVED',cancellationId:7,deliveryPaused:false}}));await flush();assert.equal(h.requests.length,1);assert.equal(p.data.task.statusText,'已关闭');assert.equal(p.data.task.closeReason,'');assert(p.data.task.closureMessage.includes('无法识别'));assert.equal(p.data.policy.actions.length,0);h.dispose()}
 })
 await check('访客不接收关闭原因、管理员编号或确认摘要，ADMIN_CLOSED为已知非暂停状态',async()=>{
  const h=setup(),w=api(h).getPublic('1');await flush();respond(h.requests.at(-1),200,detail({ownedByMe:false,publisherId:2,status:'CLOSED',closure:{reason:'PRIVATE',closedAt:at,adminId:99},confirmation:progress(),cancellation:{status:'ADMIN_CLOSED',deliveryPaused:false}}));const v=await w;assert(!JSON.stringify(v).includes('PRIVATE'));assert(!v.confirmation&&!v.closureId);assert(!v.deliveryPaused);h.dispose()
 })
 await check('接单409/TASK_CLOSED清原待确认记录并给出关闭原因，不自动再申请',async()=>{
  const h=setup(),claim=h.load(path.join(root,'services/index')).claim,w=claim.submit('1',{phone:'1234567',wechatId:''});await flush();const q=h.requests.at(-1);respond(q,202,{taskId:1,requestId:q.data.requestId,outcome:'PENDING'},'CLAIM_PENDING');await w;assert.equal(claim.getState('1').status,'pending');const retry=claim.retry('1'),reject=assert.rejects(retry,e=>e.businessCode==='TASK_CLOSED'&&e.message.includes('管理员关闭'));await flush();respond(h.requests.at(-1),409,null,'TASK_CLOSED');await reject;assert.equal(claim.getState('1').status,'idle');assert.equal(posts(h).length,2);h.dispose()
 })
 fs.writeFileSync(path.join(__dirname,'自动检查.json'),JSON.stringify({date:'2026-11-29',cases,controlled:true,newBackendRuntimeTested:false,realDualAccountTested:false},null,2));console.log(JSON.stringify({passed:cases.length}))
})().catch(e=>{console.error(e);process.exitCode=1})
