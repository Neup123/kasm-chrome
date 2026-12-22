/* Export decoded image pixels without fetching arbitrary URLs. */
(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports) module.exports=api;
  else root.KasmImageExtraction=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";
  const MAX_BYTES=300000, MAX_PIXELS=4000000;
  function fail(code,message){throw Object.assign(new Error(message),{code});}
  function extractImage(doc,selector){
    let matches;
    try{matches=doc.querySelectorAll(selector);}catch(_){fail("INVALID_SELECTOR","Invalid CSS selector.");}
    if(!matches.length) fail("ELEMENT_NOT_FOUND","Image selector matched nothing.");
    if(matches.length!==1) fail("ELEMENT_AMBIGUOUS","Image selector must match exactly one element.");
    const image=matches[0];
    if(image.tagName!=="IMG") fail("IMAGE_REQUIRED","Select an image element.");
    const width=image.naturalWidth,height=image.naturalHeight;
    if(!image.isConnected||!image.complete||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1)
      fail("IMAGE_NOT_READY","Image is not decoded.");
    if(width*height>MAX_PIXELS) fail("IMAGE_TOO_LARGE","Image exceeds the pixel limit.");
    const canvas=doc.createElement("canvas");
    canvas.width=width; canvas.height=height;
    let url;
    try{
      const ctx=canvas.getContext("2d");
      if(!ctx) fail("IMAGE_UNAVAILABLE","Canvas context unavailable.");
      ctx.drawImage(image,0,0);
      url=canvas.toDataURL("image/png");
    }catch(error){
      if(error.code==="IMAGE_UNAVAILABLE") throw error;
      fail("IMAGE_UNREADABLE","Image pixels cannot be exported.");
    }finally{canvas.width=0;canvas.height=0;}
    const match=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if(!match||match[1].length%4!==0) fail("IMAGE_UNREADABLE","Canvas did not return PNG bytes.");
    const base64=match[1], bytes=base64.length/4*3-(base64.endsWith("==")?2:base64.endsWith("=")?1:0);
    if(bytes>MAX_BYTES) fail("IMAGE_TOO_LARGE","PNG exceeds the byte limit.");
    return {mimeType:"image/png",encoding:"base64",base64,bytes,width,height};
  }
  return Object.freeze({extractImage,MAX_BYTES,MAX_PIXELS});
});
