"use strict";


/* Shared, image-space geometry: independent of equipment semantics. */
function ImageAnnotations()
{
    this.circle = function(a,w,h)
    {
        const x=a.x*w,y=a.y*h,r=a.radius*Math.min(w,h);
        if (![x,y,r,w,h].every(Number.isFinite) || w<=0 || h<=0 || r<=0 ||
            x-r < -1e-6 || y-r < -1e-6 || x+r>w+1e-6 || y+r>h+1e-6)
            throw new Error("Circle must fit inside the image");
        return {x,y,r};
    };
    this.crop = function(a,w,h)
    {
        const {x,y,r}=this.circle(a,w,h);
        const size=Math.max(1,Math.min(w,h,Math.round(2*r*(a.zoom?.padding ?? 1.5))));
        return {x:Math.max(0,Math.min(w-size,Math.round(x-size/2))),
            y:Math.max(0,Math.min(h-size,Math.round(y-size/2))),size};
    };
    this.layout = function(marker,a)
    {
        marker.style.left=100*a.x+"%";
        marker.style.top=100*a.y+"%";
        if (a.shape==="rect")
        {
            marker.style.width=100*a.width+"%";
            marker.style.height=100*a.height+"%";
        }
    };
}

function EquipmentTypes()
{
    this.axes = {
        "passive-probe":{attenuation:"Attenuation",tip:"Probe tip",groundAccessory:"Ground accessory",colourRing:"Identification ring"},
        "differential-probe":{attenuation:"Attenuation",inputAccessory:"Input accessory",bandwidthLimitHz:"Bandwidth limit"},
        "current-probe":{sensitivity:"Sensitivity",currentRangeA:"Current range",coupling:"Coupling",orientation:"Orientation"}
    };
}

/* Validate all references before changing the inventory. No executable fields. */
function validateEquipmentDetails(entry)
{
    const validId=v=>typeof v==="string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);
    const check=(ok,message)=>{if(!ok)throw new Error(message);};
    const list=(v,name,max=100)=>{check(Array.isArray(v)&&v.length<=max,"Invalid "+name);return v;};
    const unique=(v,name,max)=>{const a=list(v,name,max);check(a.every(x=>x&&validId(x.id))&&new Set(a.map(x=>x.id)).size===a.length,"Invalid or duplicate "+name+" ID");return a;};
    const txt=(v,max=4000)=>typeof v==="string"&&v.length<=max;
    const images=unique(entry.images??[],"images",40);
    for(const i of images)
        check(txt(i.label,160)&&i.label.trim()&&["overview","controls","connectors","accessory","configuration","other"].includes(i.view)&&
            typeof i.data==="string"&&i.data.length<=11000000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(i.data)&&i.data.split(",")[1].length%4===0,"Invalid equipment photograph");
    const refs=v=>{const a=list(v??[],"image references",40);check(new Set(a).size===a.length&&a.every(id=>images.some(i=>i.id===id)),"Unknown or duplicate equipment image reference");};
    if(entry.overviewImageId!==undefined)check(images.some(i=>i.id===entry.overviewImageId&&i.view==="overview"),"Unknown overview image");
    const axes=unique(entry.configurationOptions??[],"configuration axes",50);
    const known=new EquipmentTypes().axes[entry.category];
    for(const a of axes)
    {
        check(txt(a.label,160)&&a.label.trim()&&["enum","number","boolean"].includes(a.kind),"Invalid configuration axis");
        if(known)check(Object.hasOwn(known,a.id)||a.id.startsWith("custom_"),"Unknown probe configuration axis");
        if(a.kind==="enum")
        {
            const opts=unique(a.options,"configuration options",100);
            check(opts.length>0,"Configuration axis needs at least one option");
            for(const o of opts)
            {
                check(txt(o.label,160)&&o.label.trim()&&(["string","boolean"].includes(typeof o.value)||Number.isFinite(o.value)),"Invalid configuration option");
                if(a.id==="attenuation")check(typeof o.value==="number"&&o.value>0,"Attenuation must be a positive numeric ratio");
                refs(o.imageIds);
            }
        }
        if(a.kind==="number")check(Number.isFinite(a.min)&&Number.isFinite(a.max)&&a.min<=a.max&&
            (a.step===undefined||Number.isFinite(a.step)&&a.step>0),"Invalid configuration range");
    }
    const markers=new Set();
    for(const a of unique(entry.annotations??[],"equipment annotations",100))
    {
        const img=images.find(i=>i.id===a.imageId);
        check(img&&["point","rect","circle"].includes(a.shape)&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&a.x>=0&&a.x<=1&&a.y>=0&&a.y<=1&&txt(a.label,160),"Invalid equipment annotation");
        if(a.shape==="circle")check(Number.isFinite(a.radius)&&a.radius>0&&a.radius<=.5,"Invalid circle radius");
        if(a.shape==="rect")check(Number.isFinite(a.width)&&Number.isFinite(a.height)&&a.width>0&&a.height>0&&a.x+a.width<=1&&a.y+a.height<=1,"Invalid rectangle");
        if(a.marker!==undefined)
        {
            const key=a.imageId+":"+a.marker;
            check(typeof a.marker==="string"&&/^\d{1,4}$/.test(a.marker)&&!markers.has(key),"Invalid or duplicate marker");
            markers.add(key);
        }
        if(a.configurationOptionId!==undefined)check(a.shape==="circle"&&img.view==="overview"&&a.marker&&axes.some(x=>x.id===a.configurationOptionId),"Invalid configuration annotation");
        if(a.zoom!==undefined)check(a.shape==="circle"&&Number.isFinite(a.zoom.padding)&&a.zoom.padding>=1&&a.zoom.padding<=4,"Invalid zoom padding");
        refs(a.detailImageIds);
    }
    for(const p of unique(entry.configurations??[],"presets",100))
    {
        check(txt(p.label,160)&&p.label.trim()&&p.settings&&typeof p.settings==="object"&&!Array.isArray(p.settings),"Invalid preset");
        for(const [key,val] of Object.entries(p.settings))
        {
            const a=axes.find(x=>x.id===key);
            check(a&&(a.kind==="enum"?a.options.some(o=>o.id===val):a.kind==="boolean"?typeof val==="boolean":
                Number.isFinite(val)&&val>=a.min&&val<=a.max),"Unknown or invalid preset setting");
        }
        refs(p.imageIds);
    }
    if(entry.extensions!==undefined)check(entry.extensions&&typeof entry.extensions==="object"&&!Array.isArray(entry.extensions),"Invalid extensions");
    const out={};
    for(const key of ["images","overviewImageId","annotations","configurationOptions","configurations","extensions"])
        if(entry[key]!==undefined)out[key]=JSON.parse(JSON.stringify(entry[key]));
    return out;
}

function ToolInventory()
{
    this.categories = {
        "oscilloscope": ["Channels","Bandwidth","Sample rate","Memory depth","Input impedance","Trigger input/output","Ground reference"],
        "mini-scope": ["Channels","Bandwidth","Sample rate","Input limits","Isolation / ground"],
        "logic-analyser": ["Channels","Sample rate","Input voltage limits","Logic thresholds","Ground reference"],
        "multimeter": ["Voltage range","Current range / fuse","Resistance range","CAT / voltage rating"],
        "conductivity-tester": ["Test voltage / current","Continuity threshold","Input limits"],
        "component-tester": ["Supported component types","Resistance range","Capacitance range","Inductance range","ESR range","Test voltage / current","Input limits"],
        "waveform-generator": ["Frequency range","Output voltage","Output impedance","Sync output","Ground reference"],
        "passive-probe": ["Attenuation","Bandwidth","Input impedance","Input capacitance","Voltage / CAT rating","Ground lead","Compensation range","Cable length"],
        "differential-probe": ["Attenuation","Bandwidth","Differential voltage limit","Common-mode limit","CAT rating","Input impedance"],
        "current-probe": ["Sensitivity","Current range","Bandwidth","Isolation / voltage rating"],
        "shunt-resistor": ["Resistance","Tolerance","Power rating","Maximum current","Kelvin connections"],
        "power-supply": ["Voltage range","Current range","Measurement resolution","OCP","CC mode","Output isolation"],
        "other": ["Measurement capability","Range / rating","Interface"]
    };
    this.items = [];

    function text(value,max = 2000)
    {
        if (typeof value !== "string" || value.length > max)throw new Error("Invalid inventory field");
        return value;
    }

    this.add = function(entry)
    {
        if (!entry || !Object.hasOwn(this.categories,entry.category))throw new Error("Unknown tool category");
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(entry.id) || typeof entry.id !== "string" ||
            this.items.some(item => item.id === entry.id))throw new Error("Invalid or duplicate tool ID");
        const specifications = Object.create(null);
        for (const [key,value] of Object.entries(entry.specifications ?? {})) specifications[key] = text(value);
        for (const key of this.categories[entry.category])
        {
            specifications[key] = text(entry.specifications?.[key] ?? "");
        }
        const item = {
            id: entry.id, category: entry.category, label: text(entry.label,160),
            manufacturer: text(entry.manufacturer ?? "",160), model: text(entry.model ?? "",160),
            connection: text(entry.connection ?? "",160), specifications,
            source: text(entry.source ?? ""), notes: text(entry.notes ?? ""), ...validateEquipmentDetails(entry)
        };
        if (!item.label.trim())throw new Error("Tool label is required");
        this.items.push(item);
        return item;
    };

    this.replace = function(document)
    {
        if (!["oscilloscope.inventory.v1","vibediagnostics.inventory.v2"].includes(document?.schema) || !Array.isArray(document.items) ||
            document.items.length > 500)throw new Error("Invalid equipment inventory");
        const oCandidate = new ToolInventory();
        for (const item of document.items)oCandidate.add(item);
        this.items = oCandidate.items;
    };

    this.export = function() { return {schema:this.items.some(i=>["configurationOptions","images","annotations","configurations","extensions"].some(k=>Object.hasOwn(i,k)))?"vibediagnostics.inventory.v2":"oscilloscope.inventory.v1",items:this.items}; };
    this.importEquipment = function(document,mode="cancel")
    {
        if(document?.schema!=="vibediagnostics.equipment.v1"||!document.item)throw new Error("Invalid individual equipment file");
        const candidate=new ToolInventory();
        const duplicate=this.items.some(i=>i.id===document.item.id);
        if(duplicate&&mode==="cancel")throw new Error("Equipment ID already exists");
        if(!["cancel","replace","copy"].includes(mode))throw new Error("Invalid import mode");
        for(const i of this.items)if(!(duplicate&&mode==="replace"&&i.id===document.item.id))candidate.add(i);
        const entry={...document.item};
        if(duplicate&&mode==="copy")entry.id=diagnosticId("T",candidate.items);
        const result=candidate.add(entry);
        if(candidate.items.length>500)throw new Error("Inventory limit exceeded");
        this.items=candidate.items;
        return result;
    };

    this.rigolTemplate = function(id)
    {
        return {
            id, category:"oscilloscope", label:"Rigol DS1202Z-E", manufacturer:"Rigol",
            model:"DS1202Z-E", connection:"WebUSB / USBTMC",
            specifications: {
                "Channels":"2 analog",
                "Bandwidth":"200 MHz",
                "Sample rate":"1 GSa/s single; 500 MSa/s dual",
                "Memory depth":"24 Mpts single; 12 Mpts dual",
                "Input impedance":"1 MΩ nominal",
                "Trigger input/output":"External trigger input; verify AUX output mode and limits in manual",
                "Ground reference":"Earth-referenced BNC shells; common channel grounds"
            },
            source:"RIGOL DS1000Z-E data sheet: https://www.rigol.com/dam/global/downloads/brochures/en/data-sheet/oscilloscopes/DS1000Z-E_DataSheet_EN.pdf",
            notes:"Reference specifications only. Verify actual model, probe ratings, CAT limits, frequency derating and grounding before use. Studio currently reads display waveforms, not the full advertised memory."
        };
    };
}

function PCBSession()
{
    this.title = "";
    this.side = "top";
    this.photo = null;
    this.points = [];
    this.steps = [];
    this.inventory = new ToolInventory();

    function validId(id) { return typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id); }
    function text(value,max = 4000)
    {
        if (typeof value !== "string" || value.length > max)throw new Error("Invalid session field");
        return value;
    }

    this.setPhoto = function(value)
    {
        if (typeof value !== "string" || value.length > 12000000 ||
            !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))
        {
            throw new Error("Select a PNG, JPEG or WebP photo under 8 MB");
        }
        this.photo = value;
    };

    this.addPoint = function(point)
    {
        if (!this.photo || !validId(point?.id) || this.points.some(p => p.id === point.id) ||
            !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)
        {
            throw new Error("Invalid or duplicate PCB point");
        }
        const entry = {
            id:point.id, x:point.x, y:point.y, label:text(point.label,160),
            kind:text(point.kind ?? "",80), notes:text(point.notes ?? "")
        };
        if (!entry.label.trim())throw new Error("Point label is required");
        this.points.push(entry);
        return entry;
    };

    this.addStep = function(step)
    {
        if (!validId(step?.id) || this.steps.some(s => s.id === step.id) ||
            !Array.isArray(step.bindings) || step.bindings.length > 12)
        {
            throw new Error("Invalid measurement step");
        }
        const bindings = [];
        for (const binding of step.bindings)
        {
            if (!["CH1","CH2","EXT trigger input","AUX / trigger output","DMM","Logic analyser","Generator","Power supply","Other"].includes(binding.role) ||
                (binding.pointId && !this.points.some(p => p.id === binding.pointId)) ||
                (!binding.pointId && !binding.location?.trim()) ||
                (binding.referenceId && !this.points.some(p => p.id === binding.referenceId)) ||
                (binding.toolId && !this.inventory.items.some(item => item.id === binding.toolId)) ||
                (binding.accessoryId && !this.inventory.items.some(item => item.id === binding.accessoryId)))
            {
                throw new Error("Binding refers to an unknown point or equipment item");
            }
            bindings.push({
                role:binding.role, pointId:binding.pointId || "", referenceId:binding.referenceId || "",
                location:text(binding.location ?? ""), referenceLocation:text(binding.referenceLocation ?? ""),
                toolId:binding.toolId || "", accessoryId:binding.accessoryId || "",
                setup:text(binding.setup ?? "")
            });
        }
        const entry = {
            id:step.id, title:text(step.title,160), objective:text(step.objective ?? ""),
            bindings, powerState:text(step.powerState ?? "",160),
            expected:text(step.expected ?? ""), safety:text(step.safety ?? ""),
            observed:text(step.observed ?? ""),
            script:text(step.script ?? "",8192), scopeChannel:text(step.scopeChannel ?? "1",8),
            scopeInterval:text(step.scopeInterval ?? "1000",8),
            status:["planned","measured","inconclusive","skipped"].includes(step.status) ? step.status : "planned"
        };
        if (!entry.title.trim())throw new Error("Measurement title is required");
        if (!["1","2","3","4"].includes(entry.scopeChannel) || !["250","500","1000","2000","5000"].includes(entry.scopeInterval))throw new Error("Invalid scope launch settings");
        this.steps.push(entry);
        return entry;
    };

    this.replace = function(document)
    {
        if (document?.schema !== "oscilloscope.pcb.v1" || !Array.isArray(document.points) ||
            !Array.isArray(document.steps) || document.points.length > 500 || document.steps.length > 500 ||
            !["top","bottom","other"].includes(document.side))throw new Error("Invalid PCB session");
        const oCandidate = new PCBSession();
        oCandidate.title = text(document.title,160);
        oCandidate.side = document.side;
        if (document.photo !== null)oCandidate.setPhoto(document.photo);
        oCandidate.inventory.replace(document.inventory);
        for (const point of document.points)oCandidate.addPoint(point);
        for (const step of document.steps)oCandidate.addStep(step);
        this.title = oCandidate.title;
        this.side = oCandidate.side;
        this.photo = oCandidate.photo;
        this.points = oCandidate.points;
        this.steps = oCandidate.steps;
        this.inventory = oCandidate.inventory;
    };

    this.export = function(includePhoto = true)
    {
        return {
            schema:"oscilloscope.pcb.v1", title:this.title, side:this.side,
            photo:includePhoto ? this.photo : null,
            points:this.points, steps:this.steps, inventory:this.inventory.export()
        };
    };

    this.report = function()
    {
        // The text report is deliberately distinct from a restorable session.
        return {
            schema:"oscilloscope.pcb.report.v1", title:this.title, side:this.side,
            coordinateSystem:"Normalized x/y, origin top-left of original photo",
            points:this.points, steps:this.steps, inventory:this.inventory.export()
        };
    };
}

function DiagnosticFiles()
{
    this.readJSON = async function(file)
    {
        if (!file || file.size > 64000000)throw new Error("Missing file or file too large");
        return JSON.parse(await file.text());
    };

    this.download = function(name,content,type = "application/json")
    {
        const url = URL.createObjectURL(new Blob([content],{type}));
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url),2000);
    };

    this.readPhoto = function(file)
    {
        if (!file || file.size > 8000000 || !["image/png","image/jpeg","image/webp"].includes(file.type))
        {
            throw new Error("Select a PNG, JPEG or WebP photo under 8 MB");
        }
        return new Promise((resolve,reject) =>
        {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error("Cannot read photo"));
            reader.readAsDataURL(file);
        });
    };
}

function diagnosticId(prefix,items)
{
    let number = 1;
    while (items.some(item => item.id === prefix+number))number++;
    return prefix+number;
}
