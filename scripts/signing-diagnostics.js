'use strict';
const {STATUS_CODES}=require('node:http');

// web-ext 10.8.0 src/util/submit-addon.js supplies these fixed context labels.
// Never forward a child error message, stack, response body, URL or credential.
const STAGES=new Map([
  ['Upload failed','UPLOAD'],
  ['Getting details failed','DETAILS'],
  ['Submission failed (1)','CREATE_ADDON'],
  ['Submission failed (2)','SUBMIT_VERSION']
]);
const PROCESS_CODES=new Set(['ETIMEDOUT','ENOENT','EACCES','ENOBUFS','E2BIG','ENOMEM']);
const HTTP_CODES=[400,401,403,404,405,406,408,409,413,415,422,429,451,500,502,503,504];
const HTTP_REASONS=new Map(HTTP_CODES.flatMap(code=>[[String(code),code],[STATUS_CODES[code],code]]));
HTTP_REASONS.set('Unprocessable Content',422);
HTTP_REASONS.set('Content Too Large',413);

// Exact public AMO authentication messages from authentication.py and
// jwt_auth.py. Never echo remote text; unknown responses remain unclassified.
const AUTH_REASONS=new Map([
  ['Unknown JWT iss (issuer).','UNKNOWN_ISSUER'],
  ['Invalid API Key.','INVALID_API_KEY'],
  ['Error decoding signature.','SIGNATURE_DECODE_FAILED'],
  ['Invalid JWT Token.','INVALID_TOKEN'],
  ['Signature has expired.','SIGNATURE_EXPIRED'],
  ['JWT iat (issued at time) is invalid. Make sure your system clock is synchronized with something like TLSdate.','CLOCK_SKEW'],
  ['JWT exp (expiration) is too long.','TOKEN_LIFETIME'],
  ['JWT iss (issuer) claim is missing.','ISSUER_MISSING'],
  ['Wrong type for one or more keys in payload','CLAIM_TYPE_INVALID'],
  ['User account is disabled.','ACCOUNT_DISABLED'],
  ['User has not read developer agreement.','DEVELOPER_AGREEMENT_REQUIRED'],
  ['Authentication credentials were not provided.','AUTH_HEADER_MISSING'],
  ['Incorrect authentication credentials.','CREDENTIALS_REJECTED'],
  ['Invalid Authorization header. No credentials provided.','AUTH_HEADER_INVALID'],
  ['Invalid Authorization header. Credentials string should not contain spaces.','AUTH_HEADER_INVALID']
]);
function authenticationReason(body) {
  if(typeof body!=='string'||body.length>16384) return 'UNCLASSIFIED';
  try {
    const data=JSON.parse(body);
    if(!data||typeof data!=='object'||Array.isArray(data)) return 'UNCLASSIFIED';
    return AUTH_REASONS.get(data.detail)||'UNCLASSIFIED';
  }catch(_){return 'UNCLASSIFIED';}
}
function cliAuthenticationReason(stderr,header) {
  // The pinned client emits JSON.stringify(body,null,2) after the error
  // header, followed by its stack. Parse only the bounded initial object.
  const lines=String(stderr||'').split(/\r?\n/);
  const index=lines.indexOf(header);
  if(index<0) return 'UNCLASSIFIED';
  const after=lines.slice(index+1);
  if(!after.length) return 'UNCLASSIFIED';
  if(after[0].trim()!=='{') return authenticationReason(after[0]);
  const end=after.indexOf('}');
  return end<0?'UNCLASSIFIED':authenticationReason(after.slice(0,end+1).join('\n'));
}

function signingDiagnostic(result, elapsedMs) {
  const elapsed=Number.isSafeInteger(elapsedMs)&&elapsedMs>=0?elapsedMs:'unknown';
  const exit=Number.isInteger(result.status)&&result.status>=0&&result.status<=255?result.status:'unknown';
  let code='UNCLASSIFIED';
  let stage='UNKNOWN';
  let http='unknown';
  let authReason=null;
  if(result.error){
    code=PROCESS_CODES.has(result.error.code)?'SPAWN_'+result.error.code:'SPAWN_ERROR';
    stage='PROCESS';
  }else if(result.signal){
    code='CHILD_SIGNAL';stage='PROCESS';
  }else{
    // The pinned CLI prints its error stack to stderr with an unprefixed
    // WebExtError or UsageError header in non-verbose mode. Only that first
    // header is considered; response-body text never becomes a diagnosis.
    const header=String(result.stderr||'').split(/\r?\n/).find(line=>/^(?:WebExtError|UsageError): /.test(line));
    if(header){
      const match=/^WebExtError: (Upload failed|Getting details failed|Submission failed \(1\)|Submission failed \(2\)): (.+?)\.?$/.exec(header);
      if(match){
        stage=STAGES.get(match[1]);
        const status=HTTP_REASONS.get(match[2]);
        if(status!==undefined){http=status;code='HTTP_'+status;if(status===401||status===403)authReason=cliAuthenticationReason(result.stderr,header);}
        else code='AMO_RESPONSE_UNCLASSIFIED';
      }else if(header==='WebExtError: Validation failed:'){
        code='VALIDATION_FAILED';stage='VALIDATION';
      }else if(header==='WebExtError: Validation: timeout exceeded.'){
        code='VALIDATION_TIMEOUT';stage='VALIDATION';
      }else if(header==='WebExtError: Approval: timeout exceeded.'||header.startsWith('WebExtError: Approval: timeout exceeded. When approved the signed XPI file can be downloaded from ')){
        code='APPROVAL_TIMEOUT';stage='APPROVAL';
      }else if(header==='WebExtError: fetch failed'){
        code='FETCH_FAILED';stage='TRANSPORT';
      }else if(header.startsWith('UsageError: ')){
        code='CLI_USAGE_ERROR';stage='CLI';
      }
    }
  }
  return `AMO_SIGN_FAILURE code=${code} stage=${stage} http=${http} child_exit=${exit} elapsed_ms=${elapsed}`+(authReason?` auth_reason=${authReason}`:"");
}
module.exports={signingDiagnostic,authenticationReason};
