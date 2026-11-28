const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {harness,flush,root}=require('./页面检查辅助.cjs'),cases=[]
const env={mode:'real',httpBaseUrl:'http://127.0.0.1:18081',wsBaseUrl:'ws://127.0.0.1:18081'}
const event=(n=1,extra={})=>({eventId:'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),eventType:'TASK_COMPLETED',taskId:1,occurredAt:'2026-11-29T10:00:00Z',...extra})
function setup(environment=env,logged=true){
 const h=harness();if(logged)h.identity(1)
 let time=0,id=0,count=0;const jobs=new Map(),connections=[],listeners=new Set(),calls=[]
 const api={connectSocket(options){const callbacks={},s={options,closed:0,sent:[],onOpen:f=>callbacks.open=f,onMessage:f=>callbacks.message=f,onError:f=>callbacks.error=f,onClose:f=>callbacks.close=f,send:a=>s.sent.push(a),close:a=>{s.closed++;s.closeOptions=a},emit:(name,v)=>callbacks[name](v)};connections.push(s);return s},onNetworkStatusChange:f=>listeners.add(f),offNetworkStatusChange:f=>listeners.delete(f)}
 const service=h.load(path.join(root,'services/task-notices')).createTaskNotices({session:h.session,environment:()=>environment,setTimeout:(fn,ms)=>{jobs.set(++id,{fn,at:time+ms});return id},clearTimeout:i=>jobs.delete(i)})
 const advance=async ms=>{const end=time+ms;while(true){const next=[...jobs].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;time=next[1].at;jobs.delete(next[0]);next[1].fn();await flush();if(++count>1000)throw Error('timer runaway')}time=end;await flush()}
 const page={data:{taskId:'1'}},remove=service.watch(page,()=>{calls.push('GET-refresh')});service.show(page)
 return{h,service,api,jobs,connections,listeners,calls,page,remove,advance,network:v=>[...listeners].forEach(f=>f({isConnected:v})),ready:async()=>{connections.at(-1).emit('message',{data:JSON.stringify({type:'READY'})});await advance(200)},message:value=>connections.at(-1).emit('message',{data:typeof value==='string'?value:JSON.stringify(value)}),dispose:()=>{service.stop();h.dispose()}}
}
async function check(name,fn){await fn();cases.push({name,status:'passed'});console.log('PASS',name)}
;(async()=>{
 await check('WS地址为空、跨主机、带查询串或Mock环境均不连接',async()=>{
  for(const environment of [{...env,wsBaseUrl:''},{...env,wsBaseUrl:'ws://other.test'},{...env,wsBaseUrl:env.wsBaseUrl+'?token=x'},{...env,mode:'mock'}]){const s=setup(environment);s.service.start(s.api);assert.equal(s.connections.length,0);assert.equal(s.listeners.size,0);s.dispose()}
 })
 await check('未登录不连接，登录后单一连接，凭据仅在Header且等待READY',async()=>{
  const s=setup(env,false);s.service.start(s.api);assert.equal(s.connections.length,0);s.h.identity(1);assert.equal(s.connections.length,1);s.service.start(s.api);assert.equal(s.connections.length,1);const q=s.connections[0];assert.equal(q.options.url,env.wsBaseUrl+'/ws/student/tasks');assert.equal(q.options.header.Authorization,'Bearer TEST-ONLY-TOKEN-1');assert(!q.options.url.includes('TOKEN'));q.emit('open',{});await s.advance(200);assert.equal(s.calls.length,0);await s.ready();assert.equal(s.calls.length,1);s.dispose()
 })
 await check('已知事件只触发查询并合并去重，CLAIM_RESOLVED不重发接单',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();for(let n=1;n<=12;n++)s.message(event(n,{eventType:['TASK_PUBLISHED','TASK_CLAIMED','CLAIM_RESOLVED','TASK_CANCELLED','TASK_EXPIRED','PICKED_UP','DELIVERY_REQUESTED','DELIVERY_CODE_CHANGED','CONFIRMATION_UPDATED','TASK_COMPLETED','CANCELLATION_UPDATED','TASK_CLOSED'][n-1]}));await s.advance(200);assert.equal(s.calls.length,2);s.message(event(1));await s.advance(200);assert.equal(s.calls.length,2);assert.equal(s.h.requests.length,0);assert.equal(s.connections[0].sent.length,0);s.dispose()
 })
 await check('畸形/过大消息、未知事件、错任务、坏编号时间均忽略',async()=>{
  const s=setup();s.service.start(s.api);s.message(event());await s.ready();for(const v of ['bad','x'.repeat(2049),null,{},event(1,{eventType:'UNKNOWN'}),event(2,{taskId:2}),event(3,{eventId:'bad'}),event(4,{taskId:-1}),event(5,{occurredAt:'bad'})])s.message(v);await s.advance(200);assert.equal(s.calls.length,1);s.dispose()
 })
 await check('30秒PING/PONG保活，漏PONG关闭并退避重连',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();await s.advance(30000);const socket=s.connections[0];assert.equal(JSON.parse(socket.sent[0].data).type,'PING');s.message({type:'PONG'});await s.advance(30000);assert.equal(socket.sent.length,2);await s.advance(30000);assert.equal(socket.closed,1);await s.advance(1000);assert.equal(s.connections.length,2);s.dispose()
 })
 await check('READY超时、普通关闭和发送错误均重连，不退出账号',async()=>{
  for(const mode of ['ready-timeout','1011','send-fail']){const s=setup();s.service.start(s.api);if(mode==='ready-timeout')await s.advance(10000);else {await s.ready();if(mode==='1011')s.connections[0].emit('close',{code:1011});else {await s.advance(30000);s.connections[0].sent[0].fail({})}}await s.advance(1000);assert.equal(s.connections.length,2);assert(s.h.session.snapshot().authenticated);s.dispose()}
 })
 await check('连续失败最多六次退避重连，前台恢复可重新尝试',async()=>{
  const s=setup();s.service.start(s.api);for(let i=0;i<7;i++){s.connections.at(-1).emit('error',{});await s.advance(30000)}assert.equal(s.connections.length,7);assert.equal(s.jobs.size,0);s.service.foreground(false);s.service.foreground(true);assert.equal(s.connections.length,8);s.dispose()
 })
 await check('4401仅使当前会话失效，不重连，不使用旧连接退出新账号',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();s.connections[0].emit('close',{code:4401});assert(!s.h.session.snapshot().authenticated);await s.advance(60000);assert.equal(s.connections.length,1);s.h.identity(2);assert.equal(s.connections.length,2);s.connections[0].emit('close',{code:4401});assert.equal(s.h.session.snapshot().userId,'2');s.dispose()
 })
 await check('换号/退出关闭旧连接、取消旧查询，迟到消息不刷新新账号',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();const old=s.connections[0];s.message(event());s.h.identity(2);assert.equal(old.closed,1);old.emit('message',{data:JSON.stringify(event(2))});await s.advance(200);assert.equal(s.calls.length,1);await s.ready();assert.equal(s.calls.length,2);s.h.session.logout();assert.equal(s.connections[1].closed,1);assert.equal(s.jobs.size,0);s.dispose()
 })
 await check('后台和断网关闭连接，回前台/恢复联网重新连接并查询补漏',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();s.service.foreground(false);assert.equal(s.connections[0].closed,1);s.network(false);s.service.foreground(true);assert.equal(s.connections.length,1);s.network(true);assert.equal(s.connections.length,2);await s.ready();assert.equal(s.calls.length,2);s.dispose()
 })
 await check('离页取消排队；列表页接受跨任务通知；卸载移除监听',async()=>{
  const s=setup();s.service.start(s.api);await s.ready();s.message(event());s.service.hide(s.page);await s.advance(200);assert.equal(s.calls.length,1);s.page.data={};s.service.show(s.page);s.message(event(2,{taskId:2}));await s.advance(200);assert.equal(s.calls.length,2);s.message(event(3));s.remove();await s.advance(200);assert.equal(s.calls.length,2);s.dispose();assert.equal(s.listeners.size,0);assert.equal(s.jobs.size,0)
 })
 await check('查询在途合并后续事件，最多一个并发查询，结束后补查一次',async()=>{
  const s=setup();s.remove();let resolve,calls=0;const page={data:{taskId:'1'}};s.service.watch(page,()=>{calls++;return new Promise(r=>{resolve=r})});s.service.show(page);s.service.start(s.api);await s.ready();assert.equal(calls,1);for(let n=1;n<=20;n++)s.message(event(n));await s.advance(200);assert.equal(calls,1);resolve();await flush();await s.advance(200);assert.equal(calls,2);resolve();await flush();s.dispose()
 })
 fs.writeFileSync(path.join(__dirname,'通知检查.json'),JSON.stringify({date:'2026-11-29',cases,controlled:true,realSocketTested:false},null,2));console.log(JSON.stringify({passed:cases.length}))
})().catch(e=>{console.error(e);process.exitCode=1})
