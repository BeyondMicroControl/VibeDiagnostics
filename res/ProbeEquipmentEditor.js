
"use strict";

/* Probe-specific form; visual geometry itself is shared with the PCB viewer. */
function ProbeEquipmentEditor(root,onError)
{
    const oGeometry=new ImageAnnotations(),oFiles=new DiagnosticFiles();
    let draft=null,epoch=0,focus=null,selectedImage=null;
    const pendingUploads=new Set();
    const el=(tag,parent,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;parent.appendChild(n);return n;};
    const button=(p,label,fn)=>{const b=el("button",p,label);b.type="button";b.onclick=async()=>{try{await fn();}catch(e){onError(e.message);}};return b;};
    const field=(p,label,value,fn,type="text")=>{const l=el("label",p,label),i=el("input",l);i.type=type;i.value=value??"";i.onchange=()=>fn(type==="number"?Number(i.value):i.value);return i;};
    const select=(p,label,options,value,fn)=>{const l=el("label",p,label),s=el("select",l);for(const [id,name] of options){const o=el("option",s,name);o.value=id;}s.value=value??"";s.onchange=()=>fn(s.value);return s;};
    const decode=async data=>{const i=new Image();i.src=data;await i.decode();if(i.naturalWidth*i.naturalHeight>40000000)throw new Error("Image exceeds 40 megapixels");return i;};
    const canvasPhoto=(img,x,y,w,h)=>{const c=document.createElement("canvas");c.width=w;c.height=h;c.getContext("2d").drawImage(img,x,y,w,h,0,0,w,h);return c;};
    const dataOf=c=>{const data=c.toDataURL("image/png");if(data.length>11000000)throw new Error("Edited image is too large");return data;};
    const clone=v=>JSON.parse(JSON.stringify(v));
    const imageRefs=(p,holder,key="imageIds")=>{
        const list=holder[key]??[];
        const s=el("select",p);s.multiple=true;s.size=Math.min(5,Math.max(2,draft.images.length));
        s.setAttribute("aria-label","Associated photographs");
        for(const i of draft.images){const o=el("option",s,i.label);o.value=i.id;o.selected=list.includes(i.id);}
        s.onchange=()=>holder[key]=Array.from(s.selectedOptions,o=>o.value);
    };
    function removeImage(id)
    {
        if(draft.annotations.some(a=>a.imageId===id))throw new Error("Remove or relocate annotations before deleting this image");
        for(const a of draft.annotations)a.detailImageIds=(a.detailImageIds??[]).filter(v=>v!==id);
        for(const a of draft.configurationOptions)for(const o of a.options??[])o.imageIds=(o.imageIds??[]).filter(v=>v!==id);
        for(const p of draft.configurations)p.imageIds=(p.imageIds??[]).filter(v=>v!==id);
        draft.images=draft.images.filter(i=>i.id!==id);
        if(draft.overviewImageId===id)delete draft.overviewImageId;
        if(selectedImage===id)selectedImage=null;
        render();
    }
    async function upload(file,id,view)
    {
        const target=draft,data=await oFiles.readPhoto(file);await decode(data);
        if(target!==draft)throw new Error("Equipment selection changed during upload");
        const old=draft.images.find(i=>i.id===id);
        if(old)
        {
            if(draft.annotations.some(a=>a.imageId===id))throw new Error("Remove or relocate annotations before replacing an annotated image");
            old.data=data;
        }
        else
        {
            const i={id:diagnosticId("IMG",draft.images),label:file.name.slice(0,160),view,data};
            draft.images.push(i);selectedImage=i.id;
            if(view==="overview"&&!draft.overviewImageId)draft.overviewImageId=i.id;
        }
        render();
    }
    function imagePicker(p,label,id,view)
    {
        const i=el("input",p);i.type="file";i.accept="image/png,image/jpeg,image/webp";i.hidden=true;
        i.onchange=async()=>{
            if(!i.files[0])return;
            const task=upload(i.files[0],id,view);
            pendingUploads.add(task);
            try{await task;}catch(e){onError(e.message);}
            finally{pendingUploads.delete(task);i.value="";}
        };
        button(p,label,()=>i.click());
    }
    function render()
    {
        const token=++epoch;
        root.replaceChildren();
        if(!draft){root.hidden=true;return;}root.hidden=false;
        el("h3",root,"Probe configuration options");
        const defs=new EquipmentTypes().axes[draft.category]??{};
        const axes=draft.configurationOptions;
        const missing=Object.entries(defs).filter(([id])=>!axes.some(a=>a.id===id));
        if(missing.length)
        {
            let key=missing[0][0];select(root,"Add configuration feature",missing,key,v=>key=v);
            button(root,"Add feature",()=>{axes.push({id:key,label:defs[key],kind:"enum",options:[{id:"option1",label:"New option",value:key==="attenuation"?1:"new",imageIds:[]}]});render();});
        }
        for(const a of axes)
        {
            const panel=el("fieldset",root);el("legend",panel,a.label+" · "+a.id);
            field(panel,"Feature label",a.label,v=>a.label=v);
            if(a.kind!=="enum"){el("p",panel,"This feature is retained but its numeric/boolean editor is not implemented yet.");continue;}
            for(const o of a.options)
            {
                const row=el("div",panel);row.className="tool-fields";
                field(row,"Option ID",o.id,v=>{
                    if(!/^[A-Za-z0-9_-]{1,80}$/.test(v)||a.options.some(x=>x!==o&&x.id===v)){onError("Invalid or duplicate option ID");render();return;}
                    for(const p of draft.configurations)if(p.settings[a.id]===o.id)p.settings[a.id]=v;
                    o.id=v;
                });
                field(row,"Label",o.label,v=>o.label=v);
                field(row,"Value",o.value,v=>o.value=v,typeof o.value==="number"?"number":"text");
                field(row,"Preparation / limitations",o.notes??"",v=>o.notes=v);
                el("span",row,"Detail photographs (multi-select)");imageRefs(row,o);
                button(row,"Remove option",()=>{
                    if(a.options.length===1)throw new Error("Keep at least one option or remove the feature");
                    if(draft.configurations.some(p=>p.settings[a.id]===o.id))throw new Error("Option used by a preset");
                    a.options=a.options.filter(x=>x!==o);render();
                });
            }
            button(panel,"Add option",()=>{a.options.push({id:diagnosticId("option",a.options),label:"New option",value:a.id==="attenuation"?1:"new",imageIds:[]});render();});
            button(panel,"Remove feature",()=>{
                if(draft.annotations.some(x=>x.configurationOptionId===a.id)||draft.configurations.some(p=>Object.hasOwn(p.settings,a.id)))throw new Error("Feature is referenced by annotations or presets");
                draft.configurationOptions=axes.filter(x=>x!==a);render();
            });
        }
        el("h3",root,"Named configurations");
        const presets=el("textarea",root);presets.rows=5;presets.value=JSON.stringify(draft.configurations,null,2);presets.setAttribute("aria-label","Configuration presets JSON");
        presets.onchange=()=>{try{const p=JSON.parse(presets.value);if(!Array.isArray(p))throw new Error("Presets must be an array");draft.configurations=p;}catch(e){onError(e.message);}};
        el("p",root,"Presets use feature IDs and option IDs. Save equipment validates their references.");
        el("h3",root,"Equipment photographs");
        imagePicker(root,"Upload overview",null,"overview");imagePicker(root,"Upload close-up",null,"configuration");
        if(!draft.images.length){el("p",root,"Upload a photograph to create numbered circle annotations.");return;}
        const overview=draft.images.find(i=>i.id===draft.overviewImageId)??draft.images.find(i=>i.view==="overview");
        const image=draft.images.find(i=>i.id===selectedImage)??overview??draft.images[0];selectedImage=image.id;
        select(root,"Edit photograph",draft.images.map(i=>[i.id,i.label]),image.id,v=>{selectedImage=v;render();});
        field(root,"Photograph label",image.label,v=>image.label=v);
        if(image.view==="overview")button(root,"Use as primary overview",()=>{draft.overviewImageId=image.id;render();});
        imagePicker(root,"Replace photograph",image.id,image.view);
        button(root,"Delete photograph",()=>{if(confirm("Delete photograph and its detail links?"))removeImage(image.id);});
        const split=el("div",root);split.className="probe-visual";
        const left=el("div",split),right=el("div",split);
        const placementControls=el("div",left);placementControls.className="buttons";
        const placementHint=el("p",left,"Select a numbered circle on the photograph.");
        placementHint.className="hint";
        placementHint.setAttribute("role","status");
        const c=el("canvas",left);c.className="probe-photo";
        c.tabIndex=-1;
        c.setAttribute("aria-label","Equipment photograph with numbered circle annotations");
        el("p",right,"Select a numbered circle for a live zoom and configuration photographs.");
        decode(image.data).then(img=>{
            if(token!==epoch)return;
            const w=img.naturalWidth,h=img.naturalHeight;
            const scale=Math.min(1,1000/w,1000/h);c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
            const ctx=c.getContext("2d");
            const annotations=()=>draft.annotations.filter(a=>a.imageId===image.id&&a.shape==="circle");
            const draw=()=>{
                ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
                for(const a of annotations()){
                    const {x,y,r}=oGeometry.circle(a,w,h);ctx.beginPath();ctx.arc(x*c.width/w,y*c.height/h,r*c.width/w,0,2*Math.PI);
                    ctx.strokeStyle=a.id===focus?"#00a4ff":"#ff8b00";ctx.lineWidth=3;ctx.stroke();
                    ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.arc(x*c.width/w,y*c.height/h,12,0,2*Math.PI);ctx.fill();
                    ctx.font="bold 13px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle="#fff";ctx.fillText(a.marker??"",x*c.width/w,y*c.height/h);
                }
            };
            const selected=annotations().find(a=>a.id===focus)??annotations()[0];
            if(selected)focus=selected.id;
            draw();
            let placement=null,addButton=null,moveButton=null;
            const cancelButton=button(placementControls,"Cancel placement",()=>setPlacement(null));
            cancelButton.className="secondary";
            function setPlacement(mode)
            {
                placement=mode;
                cancelButton.hidden=!mode;
                addButton?.setAttribute("aria-pressed",String(mode==="add"));
                moveButton?.setAttribute("aria-pressed",String(mode==="move"));
                c.style.cursor=mode?"crosshair":annotations().length?"pointer":"default";
                c.style.outline=mode?"2px solid var(--accent)":"";
                placementHint.textContent=mode==="add"?"Click or tap the centre of the new circle.":
                    mode==="move"?"Click or tap the new centre of the selected circle. Its radius stays the same.":
                    annotations().length?"Select a circle on the photograph or pick a new centre.":
                    addButton?"Add a numbered circle to mark a feature.":"";
                if(mode)c.focus({preventScroll:true});
            }
            if(image.view==="overview"&&axes.length)
            {
                addButton=button(placementControls,"Add numbered circle",()=>setPlacement("add"));
            }
            if(selected)moveButton=button(placementControls,"Pick centre on image",()=>setPlacement("move"));
            // Keep the cancel action last and hide it in ordinary selection mode.
            placementControls.appendChild(cancelButton);
            setPlacement(null);
            left.onkeydown=e=>{
                if(e.key==="Escape"&&placement)
                {
                    e.preventDefault();
                    setPlacement(null);
                }
            };
            c.onclick=e=>{
                const rect=c.getBoundingClientRect();
                if(!rect.width||!rect.height)return;
                const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
                if(placement)
                {
                    try
                    {
                        if(placement==="add")
                        {
                            // Preserve the clicked centre, even near an edge, by reducing the default radius.
                            // The default radius is a fraction of the shorter intrinsic side.
                            const a={id:diagnosticId("ANN",draft.annotations),imageId:image.id,shape:"circle",x,y,
                                radius:Math.min(.1,Math.min(x*w,y*h,(1-x)*w,(1-y)*h)/Math.min(w,h)),
                                label:axes[0].label,configurationOptionId:axes[0].id,detailImageIds:[],zoom:{padding:1.5}};
                            const used=new Set(draft.annotations.filter(a=>a.imageId===image.id).map(a=>a.marker));
                            let n=1;
                            while(used.has(String(n)))n++;
                            a.marker=String(n);
                            oGeometry.circle(a,w,h);
                            draft.annotations.push(a);
                            focus=a.id;
                        }
                        else
                        {
                            oGeometry.circle({...selected,x,y},w,h);
                            selected.x=x;
                            selected.y=y;
                            focus=selected.id;
                        }
                        render();
                    }
                    catch(error)
                    {
                        placementHint.textContent=placement==="move"?
                            "Circle must fit inside the image. Pick a point further from the edge, or cancel and reduce the radius.":
                            "Pick a centre inside the photograph.";
                    }
                    return;
                }
                const hit=annotations().find(a=>{
                    const g=oGeometry.circle(a,w,h);
                    return Math.hypot(x*w-g.x,y*h-g.y)<=g.r;
                });
                if(hit){focus=hit.id;render();}
            };
            if(selected)
            {
                select(left,"Annotation",annotations().map(a=>[a.id,a.marker+" · "+a.label]),selected.id,v=>{focus=v;render();});
                select(left,"Configuration feature",axes.map(a=>[a.id,a.label]),selected.configurationOptionId,v=>{selected.configurationOptionId=v;selected.label=axes.find(a=>a.id===v).label;render();});
                field(left,"Marker number",selected.marker,v=>{selected.marker=v;render();});
                const change=(key,value)=>{const trial={...selected,[key]:value};oGeometry.circle(trial,w,h);selected[key]=value;render();};
                for(const [key,label] of [["x","Centre X (0–1)"],["y","Centre Y (0–1)"],["radius","Radius (short side fraction)"]])
                    field(left,label,selected[key],v=>{try{change(key,v);}catch(e){onError(e.message);render();}},"number").step="0.01";
                field(left,"Zoom padding",selected.zoom?.padding??1.5,v=>{if(v<1||v>4||!Number.isFinite(v)){onError("Padding must be 1–4");render();return;}selected.zoom={padding:v};render();},"number").step="0.1";
                button(left,"Remove circle",()=>{draft.annotations=draft.annotations.filter(a=>a!==selected);focus=null;render();});
                right.replaceChildren();el("h4",right,selected.marker+" · "+selected.label);
                const crop=oGeometry.crop(selected,w,h);
                const zoom=canvasPhoto(img,crop.x,crop.y,crop.size,crop.size);zoom.className="probe-photo";right.appendChild(zoom);
                button(right,"Save zoom as editable close-up",()=>{
                    const id=diagnosticId("IMG",draft.images);draft.images.push({id,label:selected.label+" — overview crop",view:"configuration",data:dataOf(zoom)});
                    selected.detailImageIds=[...selected.detailImageIds??[],id];render();
                });
                el("p",right,"Feature photographs");imageRefs(right,selected,"detailImageIds");
                const a=axes.find(a=>a.id===selected.configurationOptionId);
                const show=el("div",right);
                const showImages=ids=>{show.replaceChildren();for(const id of ids){const photo=draft.images.find(i=>i.id===id);if(photo){const i=el("img",show);i.src=photo.data;i.alt=photo.label;i.className="probe-photo";el("p",show,photo.label);}}};
                if(a?.options?.length)
                {
                    select(right,"Preview configuration value",a.options.map(o=>[o.id,o.label]),a.options[0].id,v=>showImages(a.options.find(o=>o.id===v).imageIds??[]));
                    showImages(a.options[0].imageIds??[]);
                }
            }
            if(!draft.annotations.some(a=>a.imageId===image.id))
            {
                button(left,"Rotate photograph 90°",()=>{
                    const out=document.createElement("canvas");out.width=h;out.height=w;
                    const g=out.getContext("2d");g.translate(h,0);g.rotate(Math.PI/2);g.drawImage(img,0,0);
                    image.data=dataOf(out);render();
                });
                const bounds=[0,0,w,h];
                ["Crop left (px)","Crop top (px)","Crop width (px)","Crop height (px)"].forEach((label,i)=>field(left,label,bounds[i],v=>bounds[i]=v,"number"));
                button(left,"Apply crop",()=>{const [x,y,cw,ch]=bounds;if(!bounds.every(Number.isInteger)||x<0||y<0||cw<1||ch<1||x+cw>w||y+ch>h)throw new Error("Invalid crop bounds");image.data=dataOf(canvasPhoto(img,x,y,cw,ch));render();});
            }
            else el("p",left,"To replace, crop or rotate an annotated overview, remove its annotations first. Detail photographs can be edited independently.");
        }).catch(e=>{if(token===epoch)onError(e.message);});
    }
    this.load=(item,category)=>{
        focus=null;selectedImage=null;
        draft=category==="passive-probe"?clone({images:item?.images??[],annotations:item?.annotations??[],configurationOptions:item?.configurationOptions??[],configurations:item?.configurations??[],...(item?.overviewImageId?{overviewImageId:item.overviewImageId}:{}),...(item?.extensions?{extensions:item.extensions}:{}),category}):null;
        render();
    };
    this.waitForUploads=async()=>{while(pendingUploads.size)await Promise.all([...pendingUploads]);};
    this.details=()=>{if(!draft)return {};const value=clone(draft);delete value.category;return value;};
    this.validatePhotos=async item=>{
        for(const photo of item.images??[]){const img=await decode(photo.data);for(const a of (item.annotations??[]).filter(a=>a.imageId===photo.id&&a.shape==="circle"))oGeometry.circle(a,img.naturalWidth,img.naturalHeight);}
    };
}
