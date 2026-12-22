'use strict';
// AMO's APIKey.new_jwt_credentials issues user:<id>:<number> and
// 64 hexadecimal characters. Remove only surrounding paste whitespace.
// Shape-only logging: fixed categories, character counts and booleans.
// No actual prefix substring, credential value, JWT, hash or fingerprint.
const ISSUER_PATTERN=/^user:\d+:\d+$/;
const SECRET_PATTERN=/^[a-fA-F0-9]{64}$/;
function issuerPrefixClass(value) {
  if(!value) return 'EMPTY';
  if(value.startsWith('user:')) return 'AMO_USER';
  if(/^eyJ/.test(value)) return 'JWT_LIKE';
  return 'OTHER';
}
function secretClass(value) {
  if(!value) return 'EMPTY';
  return /^[a-fA-F0-9]+$/.test(value)?'HEX':'OTHER';
}
function readCredentials(env=process.env,{report=()=>{}}={}) {
  const rawIssuer=env.AMO_JWT_ISSUER||'',rawSecret=env.AMO_JWT_SECRET||'';
  const issuer=rawIssuer.trim(),secret=rawSecret.trim();
  const issuerTrimmed=issuer!==rawIssuer,secretTrimmed=secret!==rawSecret;
  const issuerValid=ISSUER_PATTERN.test(issuer),secretValid=SECRET_PATTERN.test(secret);
  // Construct output only from fixed enums, lengths and booleans; never
  // serialize the input object. Report even when validation will fail.
  report([
    'AMO_CREDENTIAL_SHAPE',
    'issuer_prefix_class='+issuerPrefixClass(issuer),
    'issuer_raw_length='+rawIssuer.length,
    'issuer_trimmed_length='+issuer.length,
    'issuer_outer_whitespace='+issuerTrimmed,
    'issuer_internal_whitespace='+(/\s/.test(issuer)),
    'issuer_format_valid='+issuerValid,
    'secret_class='+secretClass(secret),
    'secret_raw_length='+rawSecret.length,
    'secret_trimmed_length='+secret.length,
    'secret_outer_whitespace='+secretTrimmed,
    'secret_internal_whitespace='+(/\s/.test(secret)),
    'secret_format_valid='+secretValid
  ].join(' '));
  if(!rawIssuer||!rawSecret) throw Error('Signing blocked: inject AMO_JWT_ISSUER and AMO_JWT_SECRET through the approved secure channel. Do not paste credentials into chat.');
  if(!issuerValid) throw Error('AMO_CREDENTIAL_INPUT_INVALID field=issuer; use the raw JWT issuer from AMO, not a JWT, URL or quoted value.');
  if(!secretValid) throw Error('AMO_CREDENTIAL_INPUT_INVALID field=secret; use the raw JWT secret from AMO, not a JWT, URL or quoted value.');
  return {issuer,secret,trimmed:issuerTrimmed||secretTrimmed};
}
module.exports={readCredentials};
