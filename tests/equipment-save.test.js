const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.join(__dirname,"..");
const code=["res/DiagnosticData.js","res/ToolManager.js"].map(p=>fs.readFileSync(path.join(root,p),"utf8")).join("\n");
const photo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=";
function fixture()
{
    const nodes=new Map();
    function node(){return {value:"",children:[],textContent:"",appendChild(n){this.children.push(n);},replaceChildren(){this.children=[];},setAttribute(){}};}
    const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},createElement:node,querySelector(){return this.getElementById("main");}};
    const downloads=[];
    const details={overviewImageId:"IMG1",images:[{id:"IMG1",label:"Overview",view:"overview",data:photo}],annotations:[{id:"ANN1",imageId:"IMG1",shape:"circle",x:.5,y:.5,radius:.1,marker:"1",label:"Tip",configurationOptionId:"tip",zoom:{padding:1.5}}],configurationOptions:[{id:"tip",label:"Tip",kind:"enum",options:[{id:"needle",label:"Needle",value:"needle",imageIds:[]}]}],configurations:[]};
    let wait=async()=>{},validate=async()=>{};
    function Editor(){this.load=()=>{};this.details=()=>JSON.parse(JSON.stringify(details));this.waitForUploads=()=>wait();this.validatePhotos=()=>validate();}
    new Function("document","ProbeEquipmentEditor","confirm","Blob","downloads",code.replace("var oToolManager = new ToolManager();","const Original=DiagnosticFiles; DiagnosticFiles=function(){Original.call(this);this.download=(name,content)=>downloads.push({name,data:JSON.parse(content)});}; new ToolManager();"))(doc,Editor,()=>true,Blob,downloads);
    const $=id=>doc.getElementById(id);
    $("category").value="passive-probe";$("category").onchange();$("label").value="Probe";
    return {$,downloads,details,setWait:f=>wait=f,setValidation:f=>validate=f};
}
test("save equipment exports current image bytes and circle coordinates",async()=>{
    const f=fixture();await f.$("saveTool").onclick();
    const saved=f.downloads[0].data.item;
    assert.equal(saved.images[0].data,photo);assert.deepEqual(saved.annotations,f.details.annotations);
    assert.equal(saved.overviewImageId,"IMG1");assert.match(f.$("status").textContent,/1 images, 1 annotations/);
    f.details.annotations[0].x=.6;await f.$("exportEquipment").onclick();
    assert.equal(f.downloads[1].data.item.annotations[0].x,.6);
    assert.equal(f.downloads[1].data.item.id,saved.id);
});
test("inventory save includes uncommitted current equipment",async()=>{
    const f=fixture();await f.$("exportInventory").onclick();
    assert.equal(f.downloads[0].data.items[0].images[0].data,photo);
    assert.deepEqual(f.downloads[0].data.items[0].annotations,f.details.annotations);
});
test("save waits for photo upload and validation failure cannot export stale data",async()=>{
    const f=fixture();let release;
    f.setWait(()=>new Promise(resolve=>release=resolve));
    const saving=f.$("saveTool").onclick();assert.equal(f.downloads.length,0);
    f.details.annotations[0].x=.7;release();await saving;
    assert.equal(f.downloads[0].data.item.annotations[0].x,.7);
    f.setWait(async()=>{});f.setValidation(async()=>{throw Error("Bad photo");});
    await f.$("exportEquipment").onclick();assert.equal(f.downloads.length,1);assert.match(f.$("status").textContent,/Not saved: Bad photo/);
});
