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

function signingDiagnostic(result, elapsedMs) {
  const elapsed=Number.isSafeInteger(elapsedMs)&&elapsedMs>=0?elapsedMs:'unknown';
  const exit=Number.isInteger(result.status)&&result.status>=0&&result.status<=255?result.status:'unknown';
  let code='UNCLASSIFIED';
  let stage='UNKNOWN';
  let http='unknown';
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
        if(status!==undefined){http=status;code='HTTP_'+status;}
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
  return `AMO_SIGN_FAILURE code=${code} stage=${stage} http=${http} child_exit=${exit} elapsed_ms=${elapsed}`;
}
module.exports={signingDiagnostic};
