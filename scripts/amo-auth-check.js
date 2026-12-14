'use strict';
// Read-only probe of the same authenticated upload resource. Reuse the
// pinned web-ext client's real JWT implementation instead of a new signer.
const {readCredentials}=require('./amo-credentials');
const {authenticationReason}=require('./signing-diagnostics');
const ENDPOINT='https://addons.mozilla.org/api/v5/addons/upload/?page_size=1';
async function boundedBody(response) {
  if(!response.body) return '';
  const reader=response.body.getReader();
  let total=0;const chunks=[];
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>16384)return '';
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function checkAuthentication(credentials,{fetchImpl=fetch}={}) {
  try{
    const {JwtApiAuth}=await import('web-ext/util/submit-addon');
    const auth=new JwtApiAuth({apiKey:credentials.issuer,apiSecret:credentials.secret});
    const response=await fetchImpl(ENDPOINT,{
      method:'GET',headers:{Authorization:await auth.getAuthHeader(),Accept:'application/json','User-Agent':'kasm-agent-auth-check'},
      redirect:'error',signal:AbortSignal.timeout(20000)
    });
    if(response.status===200){
      await response.body?.cancel();
      return {ok:true,line:'AMO_AUTH_CHECK http=200 result=AUTHENTICATED_UPLOAD_LIST'};
    }
    const reason=response.status===401||response.status===403?authenticationReason(await boundedBody(response)):'UNCLASSIFIED';
    if(response.body&&!response.body.locked)await response.body.cancel().catch(()=>{});
    const http=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:'unknown';
    return {ok:false,line:'AMO_AUTH_CHECK http='+http+' result=REJECTED auth_reason='+reason};
  }catch(_){return {ok:false,line:'AMO_AUTH_CHECK http=unknown result=LOCAL_OR_TRANSPORT_FAILURE'};}
}
async function main(){
  let credentials;
  try{credentials=readCredentials();}catch(error){console.error(error.message);process.exitCode=1;return;}
  if(credentials.trimmed)console.log('AMO_CREDENTIAL_INPUT normalized_outer_whitespace=true');
  const result=await checkAuthentication(credentials);
  (result.ok?console.log:console.error)(result.line);
  if(!result.ok)process.exitCode=1;
}
if(require.main===module)void main();
module.exports={checkAuthentication};
