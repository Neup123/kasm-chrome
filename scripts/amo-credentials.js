'use strict';
// AMO's APIKey.new_jwt_credentials issues user:<id>:<number> and
// 64 hexadecimal characters. Remove only surrounding paste whitespace.
// Never log values, lengths, fingerprints or hashes.
function readCredentials(env=process.env) {
  const rawIssuer=env.AMO_JWT_ISSUER, rawSecret=env.AMO_JWT_SECRET;
  if(!rawIssuer||!rawSecret) throw Error('Signing blocked: inject AMO_JWT_ISSUER and AMO_JWT_SECRET through the approved secure channel. Do not paste credentials into chat.');
  const issuer=rawIssuer.trim(),secret=rawSecret.trim();
  if(!/^user:\d+:\d+$/.test(issuer)) throw Error('AMO_CREDENTIAL_INPUT_INVALID field=issuer; use the raw JWT issuer from AMO, not a JWT, URL or quoted value.');
  if(!/^[a-fA-F0-9]{64}$/.test(secret)) throw Error('AMO_CREDENTIAL_INPUT_INVALID field=secret; use the raw JWT secret from AMO, not a JWT, URL or quoted value.');
  return {issuer,secret,trimmed:issuer!==rawIssuer||secret!==rawSecret};
}
module.exports={readCredentials};
