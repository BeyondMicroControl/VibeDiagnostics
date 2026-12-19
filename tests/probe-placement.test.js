const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const code=['res/DiagnosticData.js','res/ProbeEquipmentEditor.js'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n');
const photo='data:image/png;base64,AAAA';

function fixture()
{
    const rect={left:35,top:60,width:400,height:180};
    const context={clearRect(){},drawImage(){},beginPath(){},arc(){},stroke(){},fill(){},fillText(){}};
    function node(tag)
    {
        return {tag,children:[],style:{},textContent:'',value:'',hidden:false,
            appendChild(n){if(n.parent)n.parent.children=n.parent.children.filter(x=>x!==n);n.parent=this;this.children.push(n);},
            replaceChildren(){this.children=[];},setAttribute(key,value){this[key]=value;},focus(){},
            getContext(){return context;},getBoundingClientRect(){return rect;}};
    }
    function Image(){this.naturalWidth=1600;this.naturalHeight=720;this.decode=async()=>{};}
    const errors=[];
    const container=node('div');
    const {ProbeEquipmentEditor,ToolInventory}=new Function('document','Image',code+'\nreturn {ProbeEquipmentEditor,ToolInventory};')({createElement:node},Image);
    const editor=new ProbeEquipmentEditor(container,error=>errors.push(error));
    editor.load({images:[{id:'IMG1',label:'Overview',view:'overview',data:photo}],
        configurationOptions:[{id:'tip',label:'Tip',kind:'enum',options:[{id:'needle',label:'Needle',value:'needle',imageIds:[]}]}]},'passive-probe');
    const find=(predicate,n=container)=>predicate(n)?n:n.children.map(c=>find(predicate,c)).find(Boolean);
    const button=label=>find(n=>n.tag==='button'&&n.textContent===label);
    const canvas=()=>find(n=>n.tag==='canvas'&&n['aria-label']);
    const settle=()=>new Promise(resolve=>setImmediate(resolve));
    return {editor,ToolInventory,rect,errors,find,button,canvas,settle,
        async press(label){await button(label).onclick();await settle();},
        async pick(x,y){canvas().onclick({clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height});await settle();},
        annotations:()=>editor.details().annotations};
}

test('add mode uses displayed image coordinates, not default centre, and can be cancelled',async()=>{
    const f=fixture();await f.settle();
    await f.press('Add numbered circle');assert.equal(f.annotations().length,0);
    await f.press('Cancel placement');await f.pick(.25,.65);assert.equal(f.annotations().length,0);
    await f.press('Add numbered circle');await f.pick(.25,.65);
    const [a]=f.annotations();assert.equal(a.x,.25);assert.equal(a.y,.65);assert.equal(a.radius,.1);assert.equal(a.marker,'1');
    assert.equal(f.find(n=>n.tag==='label'&&n.textContent==='Centre X (0–1)').children[0].value,.25);
    await f.press('Add numbered circle');await f.pick(.85,.025);
    assert.equal(f.annotations()[1].marker,'2');assert.ok(Math.abs(f.annotations()[1].radius-.025)<1e-10);
    assert.deepEqual(f.errors,[]);
});

test('move mode preserves radius, rejects invalid edge clicks, and uses resized image bounds',async()=>{
    const f=fixture();await f.settle();await f.press('Add numbered circle');await f.pick(.25,.65);
    await f.press('Pick centre on image');await f.pick(.5,.02);
    assert.equal(f.annotations()[0].y,.65);assert.ok(f.find(n=>n.textContent.includes('Circle must fit inside the image.')));
    f.rect.width=200;f.rect.height=90;await f.pick(.75,.4);
    let [a]=f.annotations();assert.equal(a.x,.75);assert.equal(a.y,.4);assert.equal(a.radius,.1);
    await f.press('Add numbered circle');await f.pick(.25,.3);
    await f.pick(.75,.4); // Ordinary clicking selects, rather than moves or adds.
    assert.equal(f.find(n=>n.tag==='label'&&n.textContent==='Marker number').children[0].value,'1');
    await f.press('Pick centre on image');await f.press('Cancel placement');await f.pick(.6,.65);
    [a]=f.annotations();assert.equal(a.x,.75);assert.equal(a.y,.4);assert.equal(f.annotations().length,2);
    assert.deepEqual(f.errors,[]);
});

test('component tester is accepted by individual equipment and inventory JSON readers',()=>{
    const {ToolInventory}=fixture();const inv=new ToolInventory();
    const item=inv.importEquipment({schema:'vibediagnostics.equipment.v1',item:{id:'T1',category:'component-tester',label:'GM328A',specifications:{'Supported component types':'R, L, C'}}});
    assert.equal(item.specifications['Inductance range'],'');assert.equal(item.specifications['ESR range'],'');
    const restored=new ToolInventory();restored.replace(JSON.parse(JSON.stringify(inv.export())));
    assert.deepEqual(restored.export(),inv.export());
});
