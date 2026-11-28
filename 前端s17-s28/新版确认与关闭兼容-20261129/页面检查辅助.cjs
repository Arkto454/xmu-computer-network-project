const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(process.argv[2]||path.resolve(__dirname,'../miniprogram')),cases=[],clone=x=>JSON.parse(JSON.stringify(x));
const flush=async()=>{for(let i=0;i<80;i++)await Promise.resolve()};
const expiry=()=>new Date(Date.now()+3600000).toISOString();
const loginBody=(id=1,extra={})=>({accessToken:'TEST-ONLY-TOKEN-'+id,tokenType:'Bearer',expiresAt:expiry(),student:{id,nickname:null,contact:null},...extra});
const respond=(call,status,data,code='OK')=>call.success({statusCode:status,data:{code,message:'test',data}});
async function check(name,fn){await fn();cases.push({name,status:'passed'});console.log('PASS',name)}
function harness(real=true,disk=new Map(),fault={},clock={}){
 const cache=new Map(),effects=[],requests=[],logins=[],pages=[],networkListeners=new Set();let def,app,updates=0,stack=[{route:'pages/profile/index'}];
 const wx=new Proxy({}, {get(_t,key){
  if(key==='getStorageSync')return name=>{if(fault.read)throw Error('injected storage read failure');return disk.has(name)?clone(disk.get(name)):''};
  if(key==='setStorageSync')return (name,value)=>{if(fault.write)throw Error('injected storage write failure');disk.set(name,clone(value))};
  if(key==='login')return a=>logins.push(a);
  if(key==='request')return a=>requests.push(a);
  if(key==='onNetworkStatusChange')return fn=>networkListeners.add(fn);
  if(key==='offNetworkStatusChange')return fn=>networkListeners.delete(fn);
  if(['scanCode','navigateTo','navigateBack','redirectTo','switchTab','showModal','pageScrollTo','showToast','enableAlertBeforeUnload','disableAlertBeforeUnload','stopPullDownRefresh'].includes(key))return a=>{effects.push({kind:key,...a});if(key==='disableAlertBeforeUnload'&&a.complete)a.complete()};
  return()=>{throw Error('Unexpected wx '+String(key))};
 }});
 function load(name){let file=path.resolve(name);if(!file.endsWith('.js'))file+='.js';if(cache.has(file))return cache.get(file).exports;
  const mod={exports:{}};cache.set(file,mod);let source=fs.readFileSync(file,'utf8');if(file===path.join(root,'config/env.js'))source=source.replace(/const MODE = '(mock|real)'/,"const MODE = '"+(real?'real':'mock')+"'");
  vm.runInNewContext('(function(require,module,exports){'+source+'\n})',{wx,Page:d=>def=d,App:d=>app=d,getCurrentPages:()=>stack,setTimeout:clock.setTimeout||setTimeout,clearTimeout:clock.clearTimeout||clearTimeout,Date:clock.Date||Date,console:new Proxy({}, {get(){return()=>{throw Error('Unexpected console output')}}})})(r=>load(path.resolve(path.dirname(file),r)),mod,mod.exports);return mod.exports;
 }
 const session=load(path.join(root,'utils/session')).session,auth=load(path.join(root,'services/auth')).auth;
 const page=(key,query={})=>{const file=path.join(root,'pages',key,'index.js');cache.delete(file);load(file);const p={...def,data:clone(def.data),setData(v,callback){updates++;Object.assign(this.data,clone(v));if(callback)callback()}};pages.push(p);p.onLoad(query);if(p.onShow)p.onShow();return p};
 const identity=(id=1)=>session.completeLogin(session.beginLogin(),{mode:real?'real':'mock',userId:String(id),token:'TEST-ONLY-TOKEN-'+id,expiresAt:Date.now()+3600000});
 return{load,session,auth,page,identity,effects,requests,logins,networkListeners,network:value=>[...networkListeners].forEach(fn=>fn(value)),updates:()=>updates,app:()=>app,setStack:s=>stack=s,dispose:()=>pages.forEach(p=>p.onUnload())};
}
const task=(id=1,extra={})=>({id,title:'受控测试任务',type:'EXPRESS',pickupLocation:'测试公共点A',deliveryLocation:'测试公共点B',deadlineAt:expiry(),rewardAmount:0.01,status:'WAITING',createdAt:new Date().toISOString(),...extra});
const detail=(extra={})=>({...task(),publisherId:1,ownedByMe:true,description:'公开说明',privateInfo:{publisherPhone:'1234567',publisherWechat:null,privateInstructions:'TEST-PRIVATE'},...extra});
const draft=(extra={})=>({title:'受控测试任务',typeCode:'EXPRESS',pickupLocation:'测试A',deliveryLocation:'测试B',deadlineAt:expiry(),rewardText:'0.01',description:'',phone:'1234567',wechatId:'',privateNote:'TEST-PRIVATE',...extra});
const service=h=>h.load(path.join(root,'services/index')).tasks;
function form(h){const {emptyForm}=h.load(path.join(root,'utils/publish-form')),t=h.load(path.join(root,'utils/time')).localParts(Date.now()+86400000);return {...emptyForm(),title:'受控测试任务',typeCode:'EXPRESS',pickupLocation:'测试A',deliveryLocation:'测试B',deadlineDate:t.date,deadlineTime:t.time,reward:'0.01',phone:'1234567'}}

module.exports={harness,flush,respond,detail,task,root,clone};

