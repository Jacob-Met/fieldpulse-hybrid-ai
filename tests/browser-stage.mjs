let viewport='';
let latest='startup';

export function beginViewport(name) { viewport=name; }
export function lastStage() { return latest; }

export function trace(label) {
  latest=(viewport ? viewport+' · ' : '')+label;
  console.log('[verify '+new Date().toISOString()+'] '+latest);
}

// Playwright's action timeout does not cover raw CDP, page.evaluate or teardown.
export async function bounded(label,operation,milliseconds=30000) {
  trace(label);
  let timer;
  const deadline=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error(label+' exceeded '+milliseconds+'ms at '+latest)),milliseconds);
  });
  try { return await Promise.race([deadline,Promise.resolve().then(operation)]); }
  finally { clearTimeout(timer); }
}

export const setOffline=(context,value)=>bounded('set browser '+(value?'offline':'online'),()=>context.setOffline(value));
