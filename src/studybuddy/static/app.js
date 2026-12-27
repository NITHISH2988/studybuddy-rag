const API_BASE_URL=(window.STUDYBUDDY_API_URL || '').replace(/\/+$/,'');
const $=id=>document.getElementById(id);
$('api-docs').href=API_BASE_URL+'/docs';
function setStatus(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
async function request(url,options={}){if(window.StudyBuddyLocal)return window.StudyBuddyLocal(url,options);const response=await fetch(API_BASE_URL+url,options);const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'Request failed. Check the input.');return body;}
if(window.StudyBuddyLocal){$('api-docs').href='https://github.com/NITHISH2988/studybuddy-rag';$('api-docs').textContent='Project on GitHub ↗';document.querySelector('.side-foot small').textContent='Browser storage · Text similarity';}
else{$('include-web').parentElement.lastChild.textContent=' Search Wikipedia too';$('web-hint').textContent='When enabled, your question is sent to Wikipedia. Rate each option to influence future rankings.';}
const post=(url,body)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
document.querySelectorAll('[data-question]').forEach(button=>{
  button.onclick=()=>{$('question').value=button.dataset.question;$('question').focus();};
});
async function busy(button,fn){button.disabled=true;try{await fn();}catch(error){setStatus(error.message,true);}finally{button.disabled=false;}}
async function library(){const {documents}=await request('/documents');$('count').textContent=documents.length;$('library').replaceChildren();
if(!documents.length){const p=document.createElement('p');p.className='muted';p.textContent='No documents yet.';$('library').append(p);}
for(const doc of documents){const row=document.createElement('div');row.className='doc';row.id='document-'+doc.document_id;const info=document.createElement('div');const title=document.createElement('strong');title.textContent=doc.title;const meta=document.createElement('small');meta.textContent=doc.chunks+' chunks';info.append(title,meta);const remove=document.createElement('button');remove.className='remove';remove.textContent='×';remove.setAttribute('aria-label','Delete '+doc.title);remove.onclick=()=>{if(confirm('Delete this document from the local library?'))busy(remove,async()=>{await request('/documents/'+encodeURIComponent(doc.document_id),{method:'DELETE'});await library();setStatus('Document deleted.');});};row.append(info,remove);$('library').append(row);}}
$('demo').onclick=()=>busy($('demo'),async()=>{setStatus('Indexing sample notes…');const r=await request('/demo',{method:'POST'});await library();setStatus('Added '+r.documents_added+' sample documents. Try asking about solar energy.');});
$('document-form').onsubmit=e=>{e.preventDefault();busy(e.submitter,async()=>{setStatus('Indexing notes…');const r=await post('/documents',{title:$('title').value,text:$('text').value});e.target.reset();await library();setStatus('Indexed '+r.chunks_added+' chunks.');});};
$('upload-form').onsubmit=e=>{e.preventDefault();busy(e.submitter,async()=>{const file=$('file').files[0];if(!file)throw new Error('Choose a file first.');if(file.size>10*1024*1024)throw new Error('File exceeds 10 MiB.');const form=new FormData();form.append('file',file);setStatus('Indexing file…');const r=await request('/upload',{method:'POST',body:form});e.target.reset();await library();setStatus('Indexed '+r.chunks_added+' chunks.');});};
$('drop').ondragover=e=>e.preventDefault();$('drop').ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length)$('file').files=e.dataTransfer.files;};
let workspace=localStorage.getItem('studybuddy-workspace');
if(!workspace){workspace=crypto.randomUUID();localStorage.setItem('studybuddy-workspace',workspace);}
function renderOptions(options){
  $('options').replaceChildren();
  options.forEach((option,index)=>{
    const card=document.createElement('article');card.className='option-card';
    const provider=option.source||(option.kind==='notes'?'NOTES':'WIKIPEDIA');
    const label=document.createElement('small');label.className='option-label';label.textContent='[S'+(index+1)+'] · ';
    const badge=document.createElement('span');badge.className='source-badge';badge.textContent=provider;label.append(badge);
    const title=document.createElement('h3');title.textContent=option.title;
    const answer=document.createElement('p');answer.textContent=option.answer;
    const source=document.createElement(option.url||option.document_id?'a':'span');source.className='source-link';
    source.textContent=option.url?'Read on '+({WIKIPEDIA:'Wikipedia',OPENALEX:'OpenAlex',STACKOVERFLOW:'Stack Overflow'}[provider]||'source')+' ↗':option.document_id?'Show in document library':'Source: local notes';
    if(option.url){source.href=option.url;source.target='_blank';source.rel='noopener noreferrer';}
    else if(option.document_id){source.href='#document-'+option.document_id;}
    const controls=document.createElement('div');controls.className='ratings';
    const prompt=document.createElement('span');prompt.textContent='Rate this answer';controls.append(prompt);
    for(let rating=1;rating<=5;rating++){
      const button=document.createElement('button');button.type='button';button.textContent=rating;button.setAttribute('aria-label','Rate option '+(index+1)+' '+rating+' out of 5');
      button.onclick=()=>busy(button,async()=>{
        await post('/feedback',{workspace,answer_id:option.answer_id,rating});
        controls.querySelectorAll('button').forEach(b=>b.classList.toggle('selected',b===button));
        setStatus('Feedback saved. Future rankings will use your rating.');
      });controls.append(button);
    }
    const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent='Inspect source excerpt';
    const excerpt=document.createElement('p');excerpt.textContent=option.excerpt;details.append(summary,excerpt);
    card.append(label,title,answer,source,details,controls);$('options').append(card);
  });
}
$('ask-form').onsubmit=e=>{e.preventDefault();busy(e.submitter,async()=>{
  setStatus('Retrieving and ranking sources…');
  const r=await post('/research',{question:$('question').value,workspace,include_web:$('include-web').checked});
  $('empty').hidden=true;$('result').hidden=false;renderOptions(r.options);
  $('synthesis').textContent=r.synthesis||'No relevant evidence found.';
  $('generator-badge').textContent=r.generator==='extractive'?'Extractive fallback':'Synthesized via '+r.generator;
  $('research-warning').textContent=r.warning||(r.options.length<2?'Fewer than two relevant sources were found. Try adding notes or enabling web search.':'');
  setStatus(r.options.length+' answer options ready.');
});};
library().catch(e=>setStatus(e.message,true));
