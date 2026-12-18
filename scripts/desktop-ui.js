(async function () {
  'use strict';
  let desktopBusy=0,refreshUpdateText=()=>{};
  const systemLanguage=window.drumaio?.getSystemLanguage?await window.drumaio.getSystemLanguage():(navigator.language.startsWith('zh')?'zh':'en');
  let language=localStorage.getItem('drumaio.language')||systemLanguage;
  const dictionary=await (await fetch('/desktop-i18n.json')).json();
  const textCache=new WeakMap(),attrCache=new WeakMap();
  const t=(zh,en)=>language==='zh'?zh:en;
  function translate(text){
    if(language==='zh')return text;
    const trimmed=text.trim();
    if(dictionary[trimmed])return text.replace(trimmed,dictionary[trimmed]);
    return text.replace(/已导入，可补传音频|未上传音频|已标注|文件鼓谱|已导入|可补传音频|保存并导出|已导出|导出失败|未知错误|正在处理|正在加载|加载失败|处理中|未处理|已保存|小节|完成|取消|删除|重命名|复制|恢复|原始文件|原始鼓谱|原始音频|音频|鼓谱|视频|曲库|错误|失败|标题|速度|偏移|采样|播放|停止|关闭|开启|关闭|确认|替换|上传|分析|检测|分离|总计|已处理|无伴奏|有伴奏|就绪|编辑|正常|鬼音|重音|倚音|滚奏|三连音|五连音|六连音|连音|清除|选择|当前|全部|请输入|支持|不支持|文件格式|名称|文件|保存|导出/g,word=>dictionary[word]||word);
  }
  const observer=new MutationObserver(()=>localize());
  function localize(){
    observer.disconnect();
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    let node;
    while((node=walker.nextNode())){
      if(['SCRIPT','STYLE','PRE','TEXTAREA'].includes(node.parentElement?.tagName)||node.parentElement?.closest('[data-user-content],.song-name'))continue;
      let entry=textCache.get(node);
      if(!entry||entry.rendered!==node.nodeValue)entry={original:node.nodeValue};
      node.nodeValue=translate(entry.original);entry.rendered=node.nodeValue;textCache.set(node,entry);
    }
    for(const element of document.querySelectorAll('[title],[aria-label],[placeholder]'))for(const attr of ['title','aria-label','placeholder']){
      const value=element.getAttribute(attr);if(value===null)continue;
      let entries=attrCache.get(element)||{},entry=entries[attr];
      if(!entry||entry.rendered!==value)entry={original:value};
      element.setAttribute(attr,translate(entry.original));entry.rendered=element.getAttribute(attr);entries[attr]=entry;attrCache.set(element,entries);
    }
    document.documentElement.lang=language==='zh'?'zh-CN':'en';document.title=language==='zh'?'Drumaio 鼓谱工作台':'Drumaio Studio';
    observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','placeholder']});
  }
  const oldAlert=window.alert.bind(window),oldConfirm=window.confirm.bind(window),oldPrompt=window.prompt.bind(window);
  window.alert=value=>oldAlert(translate(String(value)));window.confirm=value=>oldConfirm(translate(String(value)));window.prompt=(value,initial)=>oldPrompt(translate(String(value)),initial);
  const actions=document.createElement('div');actions.className='desktop-actions';actions.innerHTML='<select id="desktopLanguage" aria-label="Language"><option value="zh">中文</option><option value="en">English</option></select><button id="aiSettings">AI 设置</button><button id="aiImport">AI 导入</button><select id="convertFormat" aria-label="Export format"><option value="dmo">DMO</option><option value="gp">Guitar Pro 7/8 (.gp)</option><option value="gpx">Guitar Pro 6 (.gpx)</option><option value="gp5">Guitar Pro 5</option><option value="gp4">Guitar Pro 4</option><option value="gp3">Guitar Pro 3</option><option value="gtp">Guitar Pro 2 (.gtp)</option><option value="musicxml">MusicXML</option><option value="mxl">MusicXML (.mxl)</option><option value="mid">MIDI</option><option value="json">JSON</option><option value="zip">ZIP (legacy)</option></select><button id="convertScore">转换导出</button>';
  document.querySelector('.toolbar').prepend(actions);
  document.getElementById('desktopLanguage').value=language;
  document.getElementById('desktopLanguage').onchange=event=>{language=event.target.value;localStorage.setItem('drumaio.language',language);localize();refreshUpdateText();};
  const dialog=document.createElement('dialog');dialog.className='desktop-dialog';document.body.append(dialog);
  window.drumaioPrepareRestart=async()=>{
    if(desktopBusy||IMPORTING_FILE||MEDIA_UPLOADING||VIDEOS.some(v=>v.job&&v.job.pct<100))return false;
    clearTimeout(saveTimer);
    if(CUR&&DIRTY)await saveGrid();
    return !DIRTY&&!desktopBusy&&!IMPORTING_FILE&&!MEDIA_UPLOADING;
  };
  const updateButton=document.createElement('button');updateButton.id='desktopUpdates';actions.append(updateButton);
  let updateState={status:'idle',currentVersion:'',canInstall:false},updateDialog;
  const updateLabels=()=>({idle:t('尚未检查','Not checked'),checking:t('正在检查…','Checking…'),current:t('已是最新版本','Up to date'),available:t('发现新版本','Update available'),downloading:t('正在下载','Downloading'),ready:t('更新已就绪','Update ready'),error:t('检查或下载失败','Update failed')});
  function renderUpdate(){
    updateButton.textContent=updateState.status==='ready'?t('重启更新','Restart to update'):t('更新','Updates');
    if(!updateDialog?.open)return;
    updateDialog.querySelector('#updateStatus').textContent=`${updateLabels()[updateState.status]||updateState.status}${updateState.availableVersion?' · '+updateState.availableVersion:''}${updateState.status==='downloading'?' · '+(updateState.progress||0)+'%':''}`;
    updateDialog.querySelector('#updateError').textContent=updateState.error||'';
    updateDialog.querySelector('#updateCurrent').textContent=t('当前版本：','Current version: ')+updateState.currentVersion;
    updateDialog.querySelector('#updateCheck').disabled=['checking','downloading'].includes(updateState.status);
    updateDialog.querySelector('#updateDownload').hidden=!updateState.canInstall||!updateState.availableVersion||['ready','checking','downloading'].includes(updateState.status);
    updateDialog.querySelector('#updateRestart').hidden=updateState.status!=='ready';
  }
  refreshUpdateText=renderUpdate;
  if(window.drumaio?.readUpdateState){updateState=await window.drumaio.readUpdateState();window.drumaio.onUpdateState(value=>{updateState=value;renderUpdate();});}
  updateButton.onclick=()=>{
    updateDialog?.remove();updateDialog=document.createElement('dialog');updateDialog.className='desktop-dialog';document.body.append(updateDialog);
    updateDialog.innerHTML=`<h2>${t('软件更新','Software updates')}</h2><p id="updateCurrent" class="note"></p><p id="updateStatus" role="status" aria-live="polite"></p><p class="note">${t('从 GitHub 官方 Release 检查并下载。Windows 免安装版可在保存编辑后重启更新。','Checks official GitHub Releases. Windows portable builds can restart to apply verified updates after saving edits.')}</p><label><span><input id="updateAutoCheck" type="checkbox"> ${t('启动时及后台自动检查','Check at startup and in the background')}</span></label><label><span><input id="updateAutoDownload" type="checkbox"> ${t('自动下载，准备好后提示重启','Download automatically; ask before restarting')}</span></label><label>${t('GitHub 只读 Token（私有仓库需要）','GitHub read-only token (required for a private repository)')}<input id="updateToken" type="password" autocomplete="off"></label><p class="note">${t('Token 需要此仓库 Contents 只读权限，仅由系统加密保存在本机。留空保留已有 Token。','Give the token read-only Contents access to this repository. It is encrypted by the OS on this computer. Leave blank to keep an existing token.')}</p><label><span><input id="updateClearToken" type="checkbox"> ${t('清除已保存的 Token','Clear saved token')}</span></label><p id="updateError" class="error" role="alert"></p><div class="row update-row"><button id="updateClose">${t('关闭','Close')}</button><button id="updateRelease">${t('发布页面','Release page')}</button><button id="updateCheck">${t('保存设置并检查','Save and check')}</button><button id="updateDownload">${t('下载更新','Download update')}</button><button id="updateRestart" class="primary">${t('保存并重启更新','Save and restart')}</button></div>`;
    updateDialog.querySelector('#updateAutoCheck').checked=updateState.autoCheck!==false;updateDialog.querySelector('#updateAutoDownload').checked=updateState.autoDownload!==false;
    updateDialog.querySelector('#updateToken').placeholder=updateState.hasToken?t('已加密保存','Saved with OS encryption'):'';
    const action=(selector,fn)=>updateDialog.querySelector(selector).onclick=async()=>{try{if(!window.drumaio?.readUpdateState)throw Error(t('请在桌面应用中使用更新功能','Open the desktop app to use updates'));await fn();}catch(error){updateDialog.querySelector('#updateError').textContent=errorText(error);}};
    updateDialog.querySelector('#updateClose').onclick=()=>updateDialog.close();
    action('#updateRelease',()=>window.drumaio.openUpdateRelease());
    action('#updateCheck',async()=>{updateState=await window.drumaio.writeUpdateSettings({autoCheck:updateDialog.querySelector('#updateAutoCheck').checked,autoDownload:updateDialog.querySelector('#updateAutoDownload').checked,token:updateDialog.querySelector('#updateToken').value,clearToken:updateDialog.querySelector('#updateClearToken').checked});updateDialog.querySelector('#updateToken').value='';updateState=await window.drumaio.checkUpdates();renderUpdate();});
    action('#updateDownload',async()=>{updateState=await window.drumaio.downloadUpdate();renderUpdate();});
    action('#updateRestart',()=>window.drumaio.installUpdate());
    updateDialog.showModal();renderUpdate();
  };
  renderUpdate();
  let settings=window.drumaio?await window.drumaio.readAISettings():{endpoint:'',model:'',key:''};
  function errorText(error){return error instanceof Error?error.message:String(error);}
  function showSettings(){
    dialog.innerHTML=`<form method="dialog"><h2>${t('AI 端点设置','AI endpoint settings')}</h2><p class="note">${t('填写兼容 Chat Completions 的完整接口地址。密钥由系统加密保存在本机；不会写入鼓谱文件。','Enter the complete Chat Completions endpoint URL. Keys are encrypted by the OS and never included in score documents.')}</p><label>Endpoint URL<input id="aiEndpoint" type="url" required placeholder="https://example.com/v1/chat/completions"></label><label>Model<input id="aiModel" required placeholder="vision-model"></label><label>API Key<input id="aiKey" type="password" autocomplete="off"></label><label><span><input id="aiPersist" type="checkbox" checked> ${t('加密保存密钥','Save key with OS encryption')}</span></label><p id="aiError" class="error"></p><div class="row"><button value="cancel">${t('取消','Cancel')}</button><button type="button" id="aiSave" class="primary">${t('保存','Save')}</button></div></form>`;
    document.getElementById('aiEndpoint').value=settings.endpoint;document.getElementById('aiModel').value=settings.model;document.getElementById('aiKey').value=settings.key;
    document.getElementById('aiSave').onclick=async()=>{
      const form=dialog.querySelector('form');if(!form.reportValidity())return;
      const next={endpoint:document.getElementById('aiEndpoint').value,model:document.getElementById('aiModel').value,key:document.getElementById('aiKey').value};
      try{const url=new URL(next.endpoint);if(!['https:','http:'].includes(url.protocol))throw Error('HTTP(S) endpoint required');if(document.getElementById('aiPersist').checked){if(!window.drumaio)throw Error(t('请在桌面应用中保存密钥；浏览器模式可取消勾选，仅本次会话使用。','Use the desktop app to save a key; uncheck for session-only browser testing.'));await window.drumaio.writeAISettings(next);}settings=next;dialog.close();}catch(error){document.getElementById('aiError').textContent=errorText(error);}
    };
    dialog.showModal();
  }
  document.getElementById('aiSettings').onclick=showSettings;
  function showImport(){
    dialog.innerHTML=`<h2>${t('AI 分析与导入','AI analysis and import')}</h2><p class="note">${t('上传图片、PDF 或含鼓谱的视频。分析结果是待人工复核的候选，不会覆盖现有歌曲。视频仅采样 24 个位置，可能未覆盖全部小节。','Upload images, PDF or a video showing notation. Results are candidates for manual review. Video samples 24 positions and may miss bars.')}</p><label>${t('歌曲名称','Score name')}<input id="aiName" required></label><label>${t('来源文件','Source file')}<input id="aiFile" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.mkv,.webm,.avi"></label><p class="note">${t('文件上限 100 MB，PDF 上限 24 页。上传内容会发送到所配置的 AI 服务。','Maximum 100 MB, PDFs up to 24 pages. Uploaded content is sent to your configured AI service.')}</p><progress id="aiProgress" hidden></progress><pre id="aiResult" data-user-content></pre><div class="row"><button id="aiClose">${t('关闭','Close')}</button><button id="aiAnalyze" class="primary">${t('分析','Analyze')}</button><button id="aiAccept" disabled>${t('导入待审核候选','Import candidate for review')}</button></div>`;
    let token;const result=document.getElementById('aiResult'),analyzeButton=document.getElementById('aiAnalyze'),acceptButton=document.getElementById('aiAccept'),progress=document.getElementById('aiProgress');
    document.getElementById('aiClose').onclick=()=>dialog.close();
    const invalidate=()=>{token=undefined;acceptButton.disabled=true;};
    document.getElementById('aiFile').onchange=invalidate;
    analyzeButton.onclick=async()=>{
      invalidate();const file=document.getElementById('aiFile').files[0];
      if(!file){result.textContent=t('请选择来源文件','Choose a source file');return;}
      if(!settings.endpoint||!settings.model){result.textContent=t('请先配置 AI 端点和模型','Configure an AI endpoint and model first');return;}
      desktopBusy++;analyzeButton.disabled=true;progress.hidden=false;result.textContent=t('正在分析，请稍候…','Analyzing, please wait…');
      try{const form=new FormData();form.append('file',file);for(const [key,value]of Object.entries(settings))form.append(key,value);const response=await fetch('/api/ai/analyze',{method:'POST',body:form});const value=await response.json();if(!response.ok)throw Error(value.error);token=value.token;result.textContent=`${value.bars} ${t('小节','bars')} · ${value.bpm} BPM · ${value.events} ${t('事件','events')}\n\n${t('待人工复核','Awaiting human review')}\n${value.warnings.join('\n')||t('模型未报告疑点；仍需复核。','The model reported no warnings; review is still required.')}`;acceptButton.disabled=false;}catch(error){result.textContent=errorText(error);}finally{desktopBusy--;progress.hidden=true;analyzeButton.disabled=false;}
    };
    acceptButton.onclick=async()=>{const name=document.getElementById('aiName').value.trim();if(!name){result.textContent=t('请填写歌曲名称','Enter a score name');return;}acceptButton.disabled=true;desktopBusy++;try{const response=await fetch('/api/ai/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,token})});const value=await response.json();if(!response.ok)throw Error(value.error);dialog.close();await refreshVideos();await loadSong(value.name);}catch(error){result.textContent=errorText(error);acceptButton.disabled=false;}finally{desktopBusy--;}};
    dialog.showModal();
  }
  document.getElementById('aiImport').onclick=showImport;
  document.getElementById('convertScore').onclick=async()=>{
    if(typeof CUR==='undefined'||!CUR){window.alert(t('请先打开鼓谱','Open a score first'));return;}
    try{await saveGrid();if(DIRTY)throw Error(t('保存失败，请先解决后重试','Save failed; resolve it before exporting'));const format=document.getElementById('convertFormat').value;const response=await fetch('/api/convert?name='+encodeURIComponent(CUR.name)+'&format='+format);if(!response.ok)throw Error((await response.json()).error);const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=CUR.name+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(error){window.alert(errorText(error));}
  };
  // Existing export icons now use the same exact-time conversion path.
  for(const [selector,format] of [['#exportMidiBtn','mid'],['#exportGp5Btn','gp5']]){const element=document.querySelector(selector);if(element)element.onclick=()=>{document.getElementById('convertFormat').value=format;document.getElementById('convertScore').click();};}
  localize();
})();
