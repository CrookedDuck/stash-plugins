(() => {
"use strict";
const $=id=>document.getElementById(id);
const backend=(new URLSearchParams(location.search).get("backend")||"").replace(/\/$/,"");
const apiUrl=p=>backend+p;
const st={token:sessionStorage.getItem("scene-splitter-token")||"",connected:false,page:1,count:0,scenes:[],selected:new Set(),clips:new Map(),options:{tag:new Map(),performer:new Map(),studio:new Map()},imageUrls:[],loading:false,stashUi:"",reloadQueued:false};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
const time=s=>`${Math.floor(s/60)}:${(s%60).toFixed(1).padStart(4,"0")}`;
function message(s,error=false){$("message").textContent=s;$("message").className=error?"error":"";}
async function api(path,opts={}){
 if(!st.token)throw Error("Enter your exporter access token first.");
 const r=await fetch(apiUrl(path),{...opts,headers:{Authorization:`Bearer ${st.token}`,...(opts.headers||{})}});
 if(!r.ok){let detail=r.status+" "+r.statusText;try{const v=await r.json();detail=typeof v.detail==="string"?v.detail:JSON.stringify(v.detail);}catch{}throw Error(detail);}
 return r.json();
}
function updateSelected(){ $("selected-count").textContent=`${st.selected.size} scene(s) selected`;$("export").disabled=!st.connected||!st.selected.size; }
function currentMode(){
 const clip_mode=$("clip-mode").value,clip_length=Number($("clip-length").value);
 if(!Number.isFinite(clip_length)||clip_length<=0||clip_length>36000)throw Error("Clip length must be between 0.1 and 36000 seconds.");
 return {clip_mode,clip_length};
}
function params(){
 const mode=currentMode();
 const p=new URLSearchParams({q:$("q").value.trim(),page:st.page,per_page:24,markers_only:$("markers-only").checked,include_intro:$("include-intro").checked,...mode});
 for(const kind of ["tag","performer","studio"]){const name=$(`${kind}-filter`).value.trim();if(name){const parsed=name.match(/\(#([0-9]+)\)$/);if(!parsed&&!st.options[kind].has(name))throw Error(`Select a suggested ${kind} from the dropdown.`);p.set(kind,parsed?parsed[1]:st.options[kind].get(name));}}
 return p;
}
function sceneCard(s){
 const id=String(s.id),selected=st.selected.has(id),chosen=st.clips.get(id),files=s.files||[],segments=s.segments||[],bad=files.length!==1;
 const labels=[...(s.performers||[]).map(x=>x.name),...(s.tags||[]).map(x=>"#"+x.name)].slice(0,6).join(" · ");
 const markers=segments.map(m=>{const on=chosen?chosen.has(m.key):true;return `<label class="segment ${on?"":"off"}" title="${esc(time(m.start)+"–"+time(m.end))}"><input type="checkbox" class="clip-toggle" data-sid="${esc(id)}" data-key="${esc(m.key)}" ${on?"checked":""}>${esc(m.label)} <span class="scene-meta">${esc(time(m.end-m.start))}</span></label>`;}).join("");
 return `<article class="scene"><div class="scene-head"><label class="scene-select"><input class="scene-toggle" type="checkbox" data-sid="${esc(id)}" ${selected?"checked":""} ${bad||!segments.length?"disabled":""}></label><img data-thumb="${esc(id)}" alt="Thumbnail" loading="lazy"><div class="details"><div class="scene-title"><a href="${esc(st.stashUi+"/scenes/"+encodeURIComponent(id))}" target="_parent">${esc(s.title||"Scene "+id)}</a></div><div class="scene-meta">#${esc(id)} · ${esc(files[0]?.width||"?")}×${esc(files[0]?.height||"?")} · ${esc(time(files[0]?.duration||0))} · ${(s.scene_markers||[]).length} markers${bad?" · multi-file unsupported":""}</div><div class="scene-meta">${esc(labels)}</div></div></div><div class="scene-segments">${markers||`<span class="scene-meta">${bad?"Multi-file scene unsupported":"No valid marker segments"}</span>`}</div></article>`;
}
async function thumbnails(){
 st.imageUrls.forEach(URL.revokeObjectURL);st.imageUrls=[];
 const images=[...document.querySelectorAll("img[data-thumb]")];
 for(let i=0;i<images.length;i+=5)await Promise.all(images.slice(i,i+5).map(async img=>{
  try{const id=img.dataset.thumb,r=await fetch(apiUrl(`/api/thumbnail/${encodeURIComponent(id)}`),{headers:{Authorization:`Bearer ${st.token}`}});if(!r.ok)return;const url=URL.createObjectURL(await r.blob());st.imageUrls.push(url);if(img.isConnected)img.src=url;}catch{}
 }));
}
function rerender(){ $("scenes").innerHTML=st.scenes.map(sceneCard).join("");void thumbnails();updateSelected();}
async function loadScenes(){
 if(!st.connected)return;if(st.loading){st.reloadQueued=true;return;}st.loading=true;$("results-summary").textContent="Loading…";
 try{const d=await api("/api/scenes?"+params());st.scenes=d.scenes;st.count=d.count;$("results-summary").textContent=d.count+" matching scenes";$("page").textContent=`Page ${st.page} / ${Math.max(1,Math.ceil(d.count/24))}`;$("prev").disabled=st.page===1;$("next").disabled=st.page*24>=d.count;$("scenes").innerHTML=st.scenes.length?st.scenes.map(sceneCard).join(""):'<div class="empty">No scenes found.</div>';void thumbnails();updateSelected();}
 catch(e){message(e.message,true);$("results-summary").textContent="Search failed";}finally{st.loading=false;if(st.reloadQueued){st.reloadQueued=false;void loadScenes();}}
}
function configureSuggestions(kind){
 let sequence=0;const input=$(`${kind}-filter`);
 input.addEventListener("input",()=>{const seq=++sequence;st.options[kind].clear();const q=input.value.trim();if(!st.connected||!q)return;
  setTimeout(async()=>{if(seq!==sequence)return;try{const rows=await api(`/api/options?kind=${kind}&q=${encodeURIComponent(q)}`);if(seq!==sequence)return;
   const list=$(`${kind}-options`);list.replaceChildren();for(const row of rows){const title=`${row.name} (#${row.id})`;st.options[kind].set(title,String(row.id));const opt=document.createElement("option");opt.value=title;list.appendChild(opt);}
  }catch(e){message(e.message,true);}},250);
 });
}
function codecUpdate(){
 const f=$("format").value,sel=$("codec"),old=sel.value;
 const choices=f==="webm"?[["vp9","VP9 / libvpx"]]:[["h264","H.264 / x264"],["h265","H.265 / x265"],["copy","Stream copy (fast)"]];
 sel.replaceChildren(...choices.map(([value,label])=>{const o=document.createElement("option");o.value=value;o.textContent=label;return o;}));
 if(choices.some(x=>x[0]===old))sel.value=old;
 const copy=sel.value==="copy";if(copy)$("resolution").value="original";
 $("resolution").disabled=copy;$("crf").disabled=copy;$("preset").disabled=copy||sel.value==="vp9";$("audio").disabled=copy;
 $("crf").max=sel.value==="vp9"?63:51;if(+$("crf").value>+$("crf").max)$("crf").value=$("crf").max;
 $("crf-value").textContent=$("crf").value;
 $("codec-note").textContent=copy?"Stream copy preserves original streams, but cuts can shift to nearby keyframes. Resolution and quality cannot be changed.":"Lower CRF means higher quality and larger files. Re-encoding gives frame-accurate cuts.";
}
async function loadJobs(){
 if(!st.connected)return;
 try{const jobs=await api("/api/jobs");$("jobs").innerHTML=jobs.length?jobs.map(j=>`<div class="job"><div class="job-head"><strong class="status-${esc(j.status)}">${esc(j.status.toUpperCase())}</strong><small>${esc(j.id)}</small></div><progress value="${Math.max(0,Math.min(1,j.progress))}" max="1"></progress><small>${j.completed} completed / ${j.failed} failed / ${j.total} clips</small>${j.current?`<small>${esc(j.current)}</small>`:""}${j.outputs?.length?`<details><summary>Output files (${j.outputs.length})</summary><small>${j.outputs.map(esc).join("<br>")}</small></details>`:""}${j.errors?.length?`<details class="errors"><summary>Errors (${j.errors.length})</summary><small>${j.errors.map(esc).join("<br>")}</small></details>`:""}${["queued","running"].includes(j.status)?`<button class="outline cancel-job" data-job="${esc(j.id)}">Cancel</button>`:""}</div>`).join(""):'<p class="hint">No jobs submitted.</p>';}catch(e){message(e.message,true);}
}
async function connect(){
 st.token=$("token").value.trim();sessionStorage.setItem("scene-splitter-token",st.token);
 try{const conf=await api("/api/config");st.stashUi=conf.stash_public_url;await api("/api/jobs");st.connected=true;$("connection").textContent="Connected to exporter";message("");updateSelected();await Promise.all([loadScenes(),loadJobs()]);}
 catch(e){st.connected=false;$("connection").textContent="Connection failed";message(e.message,true);updateSelected();}
}
async function exportSelected(){
 if(!st.selected.size)return;
 const selections={};for(const id of st.selected)if(st.clips.has(id))selections[id]=[...st.clips.get(id)];
 const data={scene_ids:[...st.selected],selections,include_intro:$("include-intro").checked,...currentMode(),
 destination:$("destination").value,per_scene_folder:$("per-scene").checked,format:$("format").value,codec:$("codec").value,
 resolution:$("resolution").value,crf:+$("crf").value,preset:$("preset").value,audio_bitrate:$("audio").value};
 $("export").disabled=true;
 try{const job=await api("/api/jobs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});message(`Queued ${job.total} clips (job ${job.id}). Original media is untouched.`);await loadJobs();}
 catch(e){message(e.message,true);}finally{updateSelected();}
}
function clipModeChanged(){
 const fixed=$("clip-mode").value==="fixed";
 $("duration-field").hidden=!fixed;
 $("include-intro").disabled=fixed;
 $("clip-mode-note").textContent=fixed
  ?"One clip starts at every selected marker and lasts up to the specified duration. Clips are shortened if the scene ends sooner; overlapping clips are allowed."
  :"Each marker starts a clip that ends at the next marker (or video end).";
 st.clips.clear();st.page=1;
 if(st.connected)void loadScenes();
}
let durationDebounce;
$("clip-mode").addEventListener("change",clipModeChanged);
$("clip-length").addEventListener("input",()=>{
 clearTimeout(durationDebounce);
 durationDebounce=setTimeout(()=>{
  try{currentMode();st.clips.clear();st.page=1;if(st.connected)void loadScenes();}
  catch(e){message(e.message,true);}
 },350);
});
$("token").value=st.token;$("connect").addEventListener("click",connect);$("token").addEventListener("keydown",e=>{if(e.key==="Enter")void connect();});
$("search-form").addEventListener("submit",e=>{e.preventDefault();st.page=1;void loadScenes();});
$("markers-only").addEventListener("change",()=>{st.page=1;void loadScenes();});
$("include-intro").addEventListener("change",()=>{st.clips.clear();st.page=1;void loadScenes();});
$("prev").addEventListener("click",()=>{if(st.page>1){st.page--;void loadScenes();}});
$("next").addEventListener("click",()=>{if(st.page*24<st.count){st.page++;void loadScenes();}});
$("select-page").addEventListener("click",()=>{for(const s of st.scenes)if(s.segments.length&&s.files.length===1)st.selected.add(String(s.id));rerender();});
$("clear-all").addEventListener("click",()=>{st.selected.clear();st.clips.clear();rerender();});
$("scenes").addEventListener("change",e=>{
 if(e.target.classList.contains("scene-toggle")){
  const id=e.target.dataset.sid;if(e.target.checked){st.selected.add(id);if(st.clips.has(id)&&!st.clips.get(id).size){st.clips.delete(id);rerender();}}else st.selected.delete(id);updateSelected();
 }else if(e.target.classList.contains("clip-toggle")){
  const id=e.target.dataset.sid,key=e.target.dataset.key,scene=st.scenes.find(s=>String(s.id)===id);if(!scene)return;
  if(!st.clips.has(id))st.clips.set(id,new Set(scene.segments.map(s=>s.key)));
  if(e.target.checked)st.clips.get(id).add(key);else st.clips.get(id).delete(key);
  e.target.parentElement.classList.toggle("off",!e.target.checked);
  if(st.clips.get(id).size)st.selected.add(id);else st.selected.delete(id);
  const cb=[...document.querySelectorAll(".scene-toggle")].find(x=>x.dataset.sid===id);if(cb)cb.checked=st.selected.has(id);
  updateSelected();
 }
});
$("format").addEventListener("change",codecUpdate);$("codec").addEventListener("change",codecUpdate);
$("crf").addEventListener("input",()=>{$("crf-value").textContent=$("crf").value;});
$("export").addEventListener("click",exportSelected);$("refresh-jobs").addEventListener("click",loadJobs);
$("jobs").addEventListener("click",async e=>{if(!e.target.classList.contains("cancel-job"))return;try{await api("/api/jobs/"+e.target.dataset.job,{method:"DELETE"});await loadJobs();}catch(err){message(err.message,true);}});
for(const kind of ["tag","performer","studio"])configureSuggestions(kind);
clipModeChanged();codecUpdate();updateSelected();setInterval(loadJobs,2500);if(st.token)void connect();
})();
