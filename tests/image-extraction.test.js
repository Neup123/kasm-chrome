"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {extractImage,MAX_BYTES,MAX_PIXELS} = require("../extension/image-extraction");

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=";
function fixture(overrides = {}, options = {}) {
  const img = {tagName:"IMG",isConnected:true,complete:true,naturalWidth:1,naturalHeight:1,...overrides};
  const calls = [];
  const canvas = {
    width:0,height:0,
    getContext(){return options.noContext ? null : {drawImage(image,x,y){calls.push([image,x,y]);if(options.tainted)throw new Error("SecurityError");}};},
    toDataURL(type){assert.equal(type,"image/png");return options.url ?? "data:image/png;base64,"+png;}
  };
  const doc = {
    querySelectorAll(selector){if(selector==="[")throw new Error("SyntaxError");return options.matches ?? [img];},
    createElement(tag){assert.equal(tag,"canvas");return canvas;}
  };
  return {doc,img,canvas,calls};
}
test("extracts PNG bytes from exactly one decoded image and releases canvas",()=>{
  const f=fixture();
  const result=extractImage(f.doc,"img");
  const decoded=Buffer.from(result.base64,"base64");
  assert.deepEqual(decoded,Buffer.from(png,"base64"));
  assert.equal(result.bytes,decoded.length);
  assert.equal(result.mimeType,"image/png");
  assert.equal(result.encoding,"base64");
  assert.deepEqual([result.width,result.height],[1,1]);
  assert.deepEqual(f.calls,[[f.img,0,0]]);
  assert.deepEqual([f.canvas.width,f.canvas.height],[0,0]);
});
test("rejects invalid, absent, ambiguous and non-image selections",()=>{
  for(const [f,selector,code] of [
    [fixture(),"[","INVALID_SELECTOR"],
    [fixture({}, {matches:[]}),"img","ELEMENT_NOT_FOUND"],
    [fixture({}, {matches:[{},{}]}),"img","ELEMENT_AMBIGUOUS"],
    [fixture({tagName:"DIV"}),"div","IMAGE_REQUIRED"]
  ])assert.throws(()=>extractImage(f.doc,selector),{code});
});
test("rejects detached, incomplete, empty and oversized decoded images",()=>{
  for(const overrides of [{isConnected:false},{complete:false},{naturalWidth:0},{naturalHeight:NaN}])
    assert.throws(()=>extractImage(fixture(overrides).doc,"img"),{code:"IMAGE_NOT_READY"});
  const f=fixture({naturalWidth:MAX_PIXELS+1});
  assert.throws(()=>extractImage(f.doc,"img"),{code:"IMAGE_TOO_LARGE"});
  assert.equal(f.calls.length,0);
});
test("bounds encoded bytes and refuses malformed or unreadable output",()=>{
  const oversized="data:image/png;base64,"+Buffer.alloc(MAX_BYTES+1).toString("base64");
  assert.throws(()=>extractImage(fixture({}, {url:oversized}).doc,"img"),{code:"IMAGE_TOO_LARGE"});
  for(const options of [{url:"data:,"},{url:"data:image/png;base64,A"},{tainted:true}]) {
    const f=fixture({},options);
    assert.throws(()=>extractImage(f.doc,"img"),{code:"IMAGE_UNREADABLE"});
    assert.deepEqual([f.canvas.width,f.canvas.height],[0,0]);
  }
  assert.throws(()=>extractImage(fixture({}, {noContext:true}).doc,"img"),{code:"IMAGE_UNAVAILABLE"});
});
