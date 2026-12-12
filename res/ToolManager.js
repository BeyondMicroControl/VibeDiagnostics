"use strict";

function ToolManager()
{
    const oInventory = new ToolInventory();
    const oFiles = new DiagnosticFiles();
    const $ = id => document.getElementById(id);
    const fields = ["label","manufacturer","model","connection","source","notes"];
    let selectedId = null;
    let specFields = {};
    let selectedItem = null;
    let busy = false;
    const oProbe = new ProbeEquipmentEditor($("probeEditor"),message=>status(message));

    function status(message) { $("status").textContent = message; }

    function renderSpecs(values = {})
    {
        $("specifications").replaceChildren();
        specFields = {};
        for (const key of oInventory.categories[$("category").value])
        {
            const label = document.createElement("label");
            label.textContent = key;
            const input = document.createElement("input");
            input.maxLength = 2000;
            input.value = values[key] || "";
            label.appendChild(input);
            $("specifications").appendChild(label);
            specFields[key] = input;
        }
    }

    function select(item)
    {
        selectedId = item?.id || null;
        selectedItem = item || null;
        $("category").value = item?.category || "oscilloscope";
        for (const key of fields)$(key).value = item?.[key] || "";
        renderSpecs(item?.specifications);
        oProbe.load(item,$("category").value);
        $("exportEquipment").disabled = false;
        $("removeTool").disabled = !selectedId;
        renderList();
    }

    function renderList()
    {
        $("toolList").replaceChildren();
        if (!oInventory.items.length)$("toolList").textContent = "No equipment saved yet.";
        for (const item of oInventory.items)
        {
            const button = document.createElement("button");
            button.textContent = item.label+" · "+item.category+" · "+item.id;
            button.setAttribute("aria-pressed",String(item.id === selectedId));
            button.onclick = () => select(item);
            $("toolList").appendChild(button);
        }
    }

    for (const category of Object.keys(oInventory.categories))
    {
        const option = document.createElement("option");
        option.value = category;
        option.textContent = category.replaceAll("-"," ");
        $("category").appendChild(option);
    }
    $("category").onchange = () => { renderSpecs();oProbe.load(selectedItem?.category===$("category").value?selectedItem:null,$("category").value); };
    $("newTool").onclick = () => select(null);
    $("rigolTemplate").onclick = () =>
    {
        const item = oInventory.rigolTemplate(diagnosticId("T",oInventory.items));
        select(item);
        selectedId = null;
        $("removeTool").disabled = true;
        status("Reference template loaded. Review the actual equipment and save to add it.");
    };
    function hasEquipmentDraft(details)
    {
        return Boolean(selectedItem || selectedId || fields.some(key=>$(key).value.trim()) ||
            Object.values(specFields).some(input=>input.value.trim()) ||
            ["images","annotations","configurationOptions","configurations"].some(key=>details[key]?.length));
    }

    async function saveEquipment(asInventory)
    {
        if(busy)return;
        busy=true;
        const main=document.querySelector("main");
        main.inert=true;
        try
        {
            status("Validating equipment and photographs…");
            await oProbe.waitForUploads();
            const details=oProbe.details();
            let item=null;
            let candidate=oInventory;
            if(!asInventory || hasEquipmentDraft(details))
            {
                const id=selectedId || diagnosticId("T",oInventory.items);
                const category=$("category").value;
                if(selectedItem && selectedItem.category!==category &&
                    !confirm("Change equipment type? Its existing type-specific configuration will be removed."))
                {
                    status("Save cancelled. Edits remain in the editor.");
                    return;
                }
                const sameType=selectedItem?.category===category;
                const entry={id,category,specifications:{...(sameType?selectedItem.specifications:{})},
                    ...(sameType?validateEquipmentDetails(selectedItem):{}),...details};
                if(category==="passive-probe" && !Object.hasOwn(details,"overviewImageId"))delete entry.overviewImageId;
                for(const key of fields)entry[key]=$(key).value;
                for(const [key,input] of Object.entries(specFields))entry.specifications[key]=input.value;
                candidate=new ToolInventory();
                for(const previous of oInventory.items)
                    if(previous.id!==id)candidate.add(previous);
                item=candidate.add(entry);
                await oProbe.validatePhotos(item);
            }
            const data=asInventory?candidate.export():{schema:"vibediagnostics.equipment.v1",item};
            const filename=asInventory?"equipment-inventory.json":item.id+".json";
            const content=JSON.stringify(data,null,2);
            if(new Blob([content]).size>64000000)throw new Error("JSON exceeds the 64 MB import limit; reduce image sizes before saving");
            // Serialize the validated current draft, never the previous saved item.
            oFiles.download(filename,content);
            oInventory.items=candidate.items;
            if(item)
            {
                selectedId=item.id;
                selectedItem=item;
                $("removeTool").disabled=false;
                renderList();
            }
            status("Download requested: "+filename+
                (item?" ("+(item.images?.length??0)+" images, "+(item.annotations?.length??0)+" annotations)":"")+
                ". Save/replace the JSON file on disk. Current edits are retained in memory.");
        }
        catch(error){status("Not saved: "+error.message+". Current edits remain in the editor.");}
        finally{main.inert=false;busy=false;}
    }
    $("saveTool").onclick = () => saveEquipment(false);
    $("removeTool").onclick = () =>
    {
        if (selectedId && confirm("Remove this equipment from the inventory?"))
        {
            oInventory.items = oInventory.items.filter(item => item.id !== selectedId);
            select(null);
            status("Equipment removed. Export to retain changes.");
        }
    };
    $("importInventory").onclick = () => $("inventoryFile").click();
    $("inventoryFile").onchange = async() =>
    {
        try
        {
            const data = await oFiles.readJSON($("inventoryFile").files[0]);
            const candidate=new ToolInventory();candidate.replace(data);
            for(const item of candidate.items)await oProbe.validatePhotos(item);
            if(oInventory.items.length&&!confirm("Replace the entire equipment inventory?"))return;
            oInventory.items=candidate.items;
            select(oInventory.items[0]);
            status("Inventory imported.");
        }
        catch (error) { status(error.message); }
        finally { $("inventoryFile").value = ""; }
    };
    $("importEquipment").onclick = () => $("equipmentFile").click();
    $("equipmentFile").onchange = async() =>
    {
        try
        {
            const data=await oFiles.readJSON($("equipmentFile").files[0]);
            const candidate=new ToolInventory();
            const preview=candidate.importEquipment(data);
            await oProbe.validatePhotos(preview);
            let mode="cancel";
            if(oInventory.items.some(i=>i.id===preview.id))
            {
                if(confirm("Equipment ID already exists. Replace that item?"))mode="replace";
                else if(confirm("Add as a new physical instance instead?"))mode="copy";
                else return;
            }
            else if(!confirm("Import "+preview.label+" into the current inventory?"))return;
            select(oInventory.importEquipment(data,mode));
            status("Equipment imported. Save inventory JSON to retain it.");
        }
        catch(error){status(error.message);}
        finally{$("equipmentFile").value="";}
    };
    $("exportEquipment").onclick = () => saveEquipment(false);
    $("exportInventory").onclick = () => saveEquipment(true);
    select(null);
}

var oToolManager = new ToolManager();
