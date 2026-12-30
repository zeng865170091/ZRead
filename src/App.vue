<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { initialState, bookProgress, chapterIndexOf, type Book, type SearchResult, type Source, type Layout, type Bookmark, type ReadingHistoryEntry, type State, type Chapter } from './models'
import BookShelf from './BookShelf.vue'
import ReaderBody from './ReaderBody.vue'
import {failureCategory,type FailureCategory} from './networkRetry'
import gplLicense from '../LICENSE?raw'
import thirdParty from '../THIRD_PARTY_NOTICES.md?raw'
const licenseTexts=import.meta.glob('../LICENSES/*.txt',{eager:true,query:'?raw',import:'default'}) as Record<string,string>
const showAbout=ref(false),showSettings=ref(false),showBackup=ref(false)
const phoneMode=ref(false),phoneBusy=ref(false),phonePreview=ref(false),phoneActual=ref<Size>();let phoneController:PhoneWindowController|undefined,unlistenPhoneMove:(()=>void)|undefined
const updateInfo=ref<UpdateStatus>(),updateBusy=ref(false),updateMessage=ref('')
const backupInput=ref<HTMLInputElement>(),backupPreview=ref<State>(),backupStatus=ref(''),backupBusy=ref(false)
import { importTxt } from './local'
import {importEpub} from './epub'
import { searchSource, searchSourcePages, openOnlineBook, loadChapter, recheckSource, sourceHasPureScript, allowedUrl } from './sources'
import {importSourceFile} from './sourceImport'
import {ensureSnapshotCapacity} from './importLimits'
import {MAX_READER_WINDOW,extendReaderWindow,locateReadingPosition} from './continuous'
import {ALL_GROUPS,groupOptions,filterSources,scopedSearchSources,groupSearchResults,type SourceState} from './sourceManagement'
import { loadState, saveState, saveReadingProgress, loadChapterBody, loadChapterBodies, fetchHtml } from './storage'
import {readingProgress,type ReadingProgress} from './readingProgress'
import {parseEditedSource,sourceEditorText,newSourceTemplate,diagnoseSource} from './sourceEditor'
import {makeHistory,addHistory,canOpenHistory,updateHistory,captureTextOffset,scrollToTextOffset,autoScrollDelta} from './readingExperience'
import {createBackup,sourceExport} from './backup'
import {readBackupFile,downloadLocalJson} from './backupFile'
import {bodySize,hasBody,backupBodyBatches} from './bodyStore'
import {checkUpdate,applyUpdate,type UpdateStatus} from './updater'
import {nativePhoneWindow,watchNativePhoneMove,PHONE_PRESETS,type PhoneWindowController,type Size} from './phoneWindow'
import {CHAPTER_PAGE_SIZE,filteredChapters,pageCount,pageItems,pageForIndex,clampSidebar} from './workbench'
import { matchesKnownBook, refreshDirectory, switchBookSource, cacheTargets, clearOnlineCache } from './bookMaintenance'
import {makeBookmark,searchCachedText,type TextMatch} from './libraryTools'
import {normalizeReaderSettings,fontCss,normalizePhonePosition,type ReaderSettings} from './readerSettings'

import {installedFonts} from './systemFonts'
const fontList=ref<string[]>([]),fontsBusy=ref(false),fontsMessage=ref('')
async function openSettings(){
  stopAutoScroll();showSettings.value=true
  if(fontsBusy.value||fontList.value.length)return
  fontsBusy.value=true
  try{fontList.value=await installedFonts();fontsMessage.value=fontList.value.length?'':'未获得系统列表，可手动填写字体名称'}
  catch{fontsMessage.value='系统字体列表读取失败，可手动填写名称'}
  finally{fontsBusy.value=false}
}
const state = ref(initialState())
const ready = ref(false), fatal = ref(''), status = ref(''), savingError = ref('')
type Tab = 'library'|'sources'|'search'|'find'
const tab = ref<Tab>('library')
const sourceFilter = ref(''), sourcePage=ref(1),sourceGroup=ref(ALL_GROUPS),sourceState=ref<SourceState>('all')
const groups=computed(()=>groupOptions(state.value.sources))
const filteredSources=computed(()=>filterSources(state.value.sources,sourceFilter.value,sourceGroup.value,sourceState.value))
const sourceTotalPages=computed(()=>Math.max(1,Math.ceil(filteredSources.value.length/60)))
const visibleSources=computed(()=>filteredSources.value.slice((sourcePage.value-1)*60,sourcePage.value*60))
const compatibleFiltered=computed(()=>filteredSources.value.filter(s=>!s.problems.length))
const testKeyword=ref(''),testingSourceId=ref('')
const diagnosticSourceId=ref(''),diagnosticResults=ref<SearchResult[]>([])
const editingSource=ref(false),editingId=ref(''),editorJson=ref(''),editorMessage=ref(''),editorProblems=ref<string[]>([])
const duplicatePolicy=ref<'skip'|'replace'>('skip')
watch([sourceFilter,sourceGroup,sourceState],()=>{sourcePage.value=1})
watch(sourceTotalPages,page=>{sourcePage.value=Math.min(page,sourcePage.value)})
watch(groups,list=>{if(sourceGroup.value&&!list.some(g=>g.id===sourceGroup.value))sourceGroup.value=ALL_GROUPS;if(searchGroup.value&&!list.some(g=>g.id===searchGroup.value))searchGroup.value=ALL_GROUPS})
const screen = ref<'shelf'|'reader'>('shelf')
const fileInput = ref<HTMLInputElement>(), sourceInput = ref<HTMLInputElement>(), reader = ref<HTMLElement>()
const query = ref(''), results = ref<SearchResult[]>([]), searching = ref(false), errors = ref<string[]>([])
const searchGroup=ref(ALL_GROUPS),searchLimit=ref(40),pagesPerSource=ref(1),searchCapped=ref(false),searchDone=ref(0),searchTotal=ref(0),searchPage=ref(1)
const availableSearchChildren=computed(()=>scopedSearchSources(state.value.sources,searchGroup.value,0).length)
const groupedResults=computed(()=>groupSearchResults(results.value))
const searchTotalPages=computed(()=>Math.max(1,Math.ceil(groupedResults.value.length/40)))
const resultPage=computed(()=>groupedResults.value.slice((searchPage.value-1)*40,searchPage.value*40))
watch(searchTotalPages,page=>{searchPage.value=Math.min(page,searchPage.value)})
const maintenance=ref(''),maintenanceError=ref(''), switchCandidates=ref<SearchResult[]>([]),switchFor=ref(''),switchChecked=ref(0),switchTotal=ref(0)
const cacheDone=ref(0),cacheTotal=ref(0),cacheLimit=ref(20),cacheMode=ref<'current'|'all'|'range'>('current'),cacheFrom=ref(1),cacheTo=ref(100),cacheFailed=ref(0),cacheIssues=ref<string[]>([])
const healthDone=ref(0),healthTotal=ref(0),healthPassed=ref(0),healthEmpty=ref(0),healthFailed=ref(0)
const healthLabel:Record<FailureCategory,string>={timeout:'超时',network:'网络',http:'HTTP',policy:'规则边界',rule:'解析',other:'其他'}
let maintenanceGeneration=0
const busy = ref(false), loadingChapter = ref(false), chapterError = ref('')
const renderIndices=ref<number[]>([]),paging=ref(false),pagingError=ref(''),pagingDirection=ref<1|-1>(1)
const pendingChapterLoads=new Map<string,Promise<void>>()
const chapterUrlSets=new WeakMap<Chapter[],ReadonlySet<string>>()
function knownChapterUrls(b:Book){
  let urls=chapterUrlSets.get(b.chapters)
  if(!urls){urls=new Set(b.chapters.flatMap(c=>c.url?[allowedUrl(currentSource(b.sourceId)!.origin,c.url)]:[]));chapterUrlSets.set(b.chapters,urls)}
  return urls
}
let selectionGeneration = 0, searchGeneration = 0, scrollFrame=0
let activeHistoryId='',autoFrame=0,autoTimestamp=0,autoRemainder=0
const autoScrolling=ref(false)
let saveTimer: ReturnType<typeof setTimeout> | undefined, restoring = false
type BodyRef={book:Book;chapter:Chapter;text:string;bytes:number}
const loadedBodies=new Map<Chapter,Book>()
let pendingSnapshot:{raw:string;bodies:BodyRef[]}|undefined,writing=false,progressTimer:ReturnType<typeof setTimeout>|undefined
const pendingReadings=new Map<string,ReadingProgress>()
let snapshotFailed=false
const book = computed(() => state.value.books.find(b => b.id === state.value.activeBookId))
const chapterIndex = computed(() => book.value?chapterIndexOf(book.value,book.value.position.chapterId):-1)
const chapter = computed(() => book.value?.chapters[chapterIndex.value])
const chapterQuery=ref(''),chapterPage=ref(1),sidebarPreview=ref<number>(),sidebarResizeStart=ref<{x:number;width:number}>()
const chapterFiltered=computed(()=>filteredChapters(book.value?.chapters??[],chapterQuery.value))
const chapterPages=computed(()=>pageCount(chapterFiltered.value.length,CHAPTER_PAGE_SIZE))
const chapterRows=computed(()=>pageItems(chapterFiltered.value,chapterPage.value,CHAPTER_PAGE_SIZE))
watch(()=>book.value?.id,()=>{chapterQuery.value='';chapterPage.value=pageForIndex(chapterIndex.value,CHAPTER_PAGE_SIZE)})
watch(chapterQuery,()=>{chapterPage.value=chapterQuery.value.trim()?1:pageForIndex(chapterIndex.value,CHAPTER_PAGE_SIZE)})
watch(chapterPages,max=>{chapterPage.value=Math.min(max,chapterPage.value)})
watch(chapterIndex,()=>{if(!chapterQuery.value.trim())chapterPage.value=pageForIndex(chapterIndex.value,CHAPTER_PAGE_SIZE)})
function revealCurrentChapter(){
  chapterQuery.value='';chapterPage.value=pageForIndex(chapterIndex.value,CHAPTER_PAGE_SIZE)
  void nextTick().then(()=>document.querySelector('.chapter-row.selected')?.scrollIntoView({block:'nearest'}))
}
function startSidebarResize(e:PointerEvent){
  if(e.button!==0)return
  stopAutoScroll();restoring=true
  const target=e.currentTarget as HTMLDivElement
  sidebarResizeStart.value={x:e.clientX,width:document.querySelector('.sidebar')?.getBoundingClientRect().width??state.value.settings.sidebarWidth}
  target.setPointerCapture(e.pointerId);e.preventDefault()
}
function moveSidebarResize(e:PointerEvent){
  const start=sidebarResizeStart.value;if(!start)return
  sidebarPreview.value=clampSidebar(start.width+e.clientX-start.x)
}
async function finishSidebarResize(){
  if(!sidebarResizeStart.value)return
  sidebarResizeStart.value=undefined
  const width=sidebarPreview.value;sidebarPreview.value=undefined
  if(width!==undefined)await changeSettings({sidebarWidth:width})
  else restoring=false
}
function keyboardSidebar(e:KeyboardEvent){
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return
  e.preventDefault();void changeSettings({sidebarWidth:clampSidebar(state.value.settings.sidebarWidth+(e.key==='ArrowRight'?20:-20))})
}
const visibleChapters=computed(()=>renderIndices.value.flatMap(index=>{
  const c=book.value?.chapters[index]
  return c?[{index,c}]:[]
}))
const findInput=ref<HTMLInputElement>()
const bookmarkLabel=ref(''),textQuery=ref(''),textMatches=ref<TextMatch[]>([]),textSearching=ref(false),textFindStatus=ref(''),textFor=ref('')
let textGeneration=0
watch(()=>book.value?.id,()=>{textGeneration++;textSearching.value=false;textMatches.value=[];textFindStatus.value='';textFor.value=''})
const readerStyle=computed(()=>({fontSize:state.value.settings.fontSize+'px',lineHeight:state.value.settings.lineHeight,fontFamily:fontCss(state.value.settings.font,state.value.settings.systemFont),'--reader-width':state.value.settings.readerWidth+'px','--paragraph-gap':state.value.settings.paragraphSpacing+'px','--page-margin':state.value.settings.pageMargin+'px',color:state.value.settings.customColors?state.value.settings.readerForeground:undefined,backgroundColor:state.value.settings.customColors?state.value.settings.readerBackground:undefined}))
const cachedCount=computed(()=>book.value?.chapters.filter(hasBody).length??0)
const progress = computed(() => book.value ? bookProgress(book.value) : 0)
const enabledCount = computed(() => state.value.sources.filter(s => s.enabled && !s.problems.length).length)

function captureBodyRefs():BodyRef[]{
  return state.value.books.flatMap(b=>b.chapters.flatMap(c=>c.text===undefined||c.cached?[]:[{book:b,chapter:c,text:c.text,bytes:bodySize(c.text)}]))
}
function serializeForSave():string{
  return JSON.stringify({...state.value,books:state.value.books.map(b=>({...b,chapters:b.chapters.map(c=>c.cached?{...c,text:undefined}:c)}))})
}
function evictBodies(){
  if(loadingChapter.value||paging.value)return
  const current=book.value
  const visible=new Set(screen.value==='reader'?visibleChapters.value.map(x=>x.c.id):[])
  if(screen.value==='reader'&&current)visible.add(current.position.chapterId)
  for(const [c,b] of loadedBodies){
    if(!state.value.books.includes(b)||!b.chapters.includes(c)||c.text===undefined){loadedBodies.delete(c);continue}
    if(c.cached&&(b!==current||!visible.has(c.id))){delete c.text;loadedBodies.delete(c)}
  }
}
function markBodyRefs(refs:BodyRef[]){
  for(const item of refs){
    const {book:b,chapter:c,text,bytes}=item
    if(state.value.books.includes(b)&&b.chapters.includes(c)&&c.text===text){
      c.cached=true;c.cachedBytes=bytes;loadedBodies.set(c,b)
    }
  }
  evictBodies()
}
function persist() {
  if (!ready.value) return
  if(saveTimer)clearTimeout(saveTimer)
  if(progressTimer)clearTimeout(progressTimer)
  saveTimer=undefined;progressTimer=undefined
  // Snapshot captures all pending reading positions. The storage transaction
  // atomically clears older overlays, so the queue never applies stale data
  // to a replaced or deleted book.
  try{pendingSnapshot={raw:serializeForSave(),bodies:captureBodyRefs()};pendingReadings.clear()}
  catch(e){savingError.value='保存失败：'+String(e);return}
  if(!writing)void drainWrites()
}
function scheduleFullSave(){
  if(!ready.value||saveTimer)return
  saveTimer=setTimeout(persist,800)
}
function queueReading(b:Book){
  if(!ready.value||book.value!==b||backupBusy.value||updateBusy.value)return
  // Reinsert to keep last-active ordering across rapid book switches.
  pendingReadings.delete(b.id);pendingReadings.set(b.id,readingProgress(b))
  if(!progressTimer)progressTimer=setTimeout(()=>{progressTimer=undefined;if(!writing)void drainWrites()},400)
}
function flushReading(){
  if(progressTimer)clearTimeout(progressTimer)
  progressTimer=undefined
  if(!writing)void drainWrites()
}
async function drainWrites(){
  writing=true
  try{
    while(pendingSnapshot!==undefined||(!progressTimer&&pendingReadings.size)){
      if(pendingSnapshot!==undefined){
        const snapshot=pendingSnapshot;pendingSnapshot=undefined
        try{await saveState(snapshot.raw);markBodyRefs(snapshot.bodies);snapshotFailed=false;savingError.value=''}
        catch(e){snapshotFailed=true;savingError.value='保存失败：'+String(e)}
      }else{
        const items=[...pendingReadings.values()];pendingReadings.clear()
        for(const value of items){
          try{await saveReadingProgress(value);if(!snapshotFailed)savingError.value=''}
          catch(e){savingError.value='进度保存失败：'+String(e)}
        }
      }
    }
  }finally{writing=false}
}
function message(e: unknown) { status.value = e instanceof Error ? e.message : String(e) }
function currentSource(id?: string) { return state.value.sources.find(s => s.id === id) }
function readMetrics(){
  const target=reader.value
  if(!target)return []
  const top=target.getBoundingClientRect().top
  return [...target.querySelectorAll<HTMLElement>('.reader-chapter')].map(el=>{
    const rect=el.getBoundingClientRect()
    return {index:Number(el.dataset.chapterIndex),top:rect.top-top+target.scrollTop,height:rect.height}
  })
}
function afterFrame():Promise<void>{return new Promise(resolve=>requestAnimationFrame(()=>resolve()))}
async function restoreScroll(position:Book['position'],generation=selectionGeneration){
  restoring=true
  await nextTick()
  if(generation!==selectionGeneration)return
  const target=reader.value, metric=readMetrics().find(s=>s.index===chapterIndex.value)
  if(target&&metric){
    // Legacy saved positions used the scrollable height of a single chapter.
    // New positions are relative to a section rather than the whole loaded window.
    const span=position.anchor==='section'||position.anchor==='text'?metric.height:Math.max(0,metric.height-target.clientHeight)
    if(position.anchor!=='text'||position.offset===undefined||!scrollToTextOffset(target,chapterIndex.value,position.offset))
      target.scrollTop=Math.max(0,metric.top-8+span*Math.max(0,Math.min(1,position.ratio)))
  }
  await afterFrame()
  if(generation===selectionGeneration)restoring=false
}
async function ensureChapterText(b:Book,index:number):Promise<void>{
  const c=b.chapters[index];if(!c)throw new Error('章节不存在')
  if(c.text!==undefined)return
  const key=b.id+'::'+b.sourceId+'::'+c.id
  const existing=pendingChapterLoads.get(key);if(existing)return existing
  const p=(async()=>{
    if(c.cached){
      const body=await loadChapterBody(b,c)
      if(!state.value.books.includes(b)||!b.chapters.includes(c)||!c.cached)throw new Error('书籍或正文缓存已变更，请重试')
      if(body!==undefined){c.text=body;loadedBodies.set(c,b);return}
      if(b.kind==='local')throw new Error('本地正文存储缺失，请从备份恢复')
      delete c.cached;delete c.cachedBytes
    }
    if(b.kind==='local')throw new Error('本地正文缺失，请从备份恢复')
    const source=currentSource(b.sourceId)
    if(!source)throw new Error('书源不存在，已缓存章节仍可阅读')
    const content=await loadChapter(source,c,(o,u,r)=>fetchHtml(o,u,r,()=>state.value.books.includes(b)&&b.chapters.includes(c)&&currentSource(b.sourceId)===source),b.chapters[index+1]?.url,knownChapterUrls(b))
    if(!state.value.books.includes(b)||!b.chapters.includes(c)||currentSource(b.sourceId)!==source)throw new Error('书籍或书源已变更，请重试')
    if(!content)throw new Error('未获取到正文')
    c.text=content;loadedBodies.set(c,b)
    try{ensureSnapshotCapacity(state.value);scheduleFullSave()}catch(e){delete c.text;throw e}
  })()
  pendingChapterLoads.set(key,p)
  try{await p}finally{if(pendingChapterLoads.get(key)===p)pendingChapterLoads.delete(key)}
}
async function loadAdjacent(direction:1|-1,retry=false):Promise<boolean>{
  const b=book.value,target=reader.value
  const generation=selectionGeneration
  if(!b||!target||screen.value!=='reader'||loadingChapter.value||paging.value||!state.value.settings.continuous)return false
  if(pagingError.value&&!retry)return false
  const candidate=direction===1?(renderIndices.value[renderIndices.value.length-1]??-1)+1:(renderIndices.value[0]??0)-1
  if(candidate<0||candidate>=b.chapters.length||!extendReaderWindow(renderIndices.value,direction,chapterIndex.value,b.chapters.length))return false
  paging.value=true;pagingDirection.value=direction;pagingError.value=''
  try{
    await ensureChapterText(b,candidate)
    if(generation!==selectionGeneration||b.id!==book.value?.id||screen.value!=='reader')return false
    const next=extendReaderWindow(renderIndices.value,direction,chapterIndex.value,b.chapters.length)
    if(!next||!next.includes(candidate))return false
    const active=chapterIndex.value
    const before=readMetrics().find(m=>m.index===active)
    const scroll=target.scrollTop
    restoring=true;renderIndices.value=next
    await nextTick()
    if(generation!==selectionGeneration)return false
    const after=readMetrics().find(m=>m.index===active)
    if(before&&after)target.scrollTop=scroll+after.top-before.top
    await afterFrame()
    if(generation===selectionGeneration){restoring=false;evictBodies()}
    return true
  }catch(e){
    if(generation===selectionGeneration)pagingError.value=(direction===1?'下一章':'上一章')+'未加载：'+String(e instanceof Error?e.message:e)
    return false
  }finally{
    if(generation===selectionGeneration){paging.value=false;restoring=false;evictBodies()}
  }
}
async function fillShortReader(generation:number){
  // Load one neighbor up front; fill a short local chapter window only
  // until it becomes scrollable, with strict caps on speculative online I/O.
  if(!state.value.settings.continuous)return
  const limit=book.value?.kind==='online'?3:MAX_READER_WINDOW
  for(let i=0;i<limit&&generation===selectionGeneration;i++){
    if(i>0&&reader.value&&reader.value.scrollHeight-reader.value.clientHeight-reader.value.scrollTop>Math.max(480,reader.value.clientHeight*2.5))break
    if(!await loadAdjacent(1))break
  }
}
function finishHistory(){
  const b=book.value
  if(!activeHistoryId||!b)return
  state.value.history=updateHistory(state.value.history,activeHistoryId,b);activeHistoryId='';scheduleFullSave()
}
function startHistory(b:Book){
  if(activeHistoryId)return
  const record=makeHistory(b);state.value.history=addHistory(state.value.history,record);activeHistoryId=record.id;scheduleFullSave()
}
function stopAutoScroll(reason?:string){
  if(!autoScrolling.value)return
  autoScrolling.value=false;if(autoFrame)cancelAnimationFrame(autoFrame);autoFrame=0
  if(reason)status.value=reason
}
function tickAutoScroll(now:number){
  if(!autoScrolling.value)return
  const target=reader.value,b=book.value
  if(document.hidden||screen.value!=='reader'||!target||!b||chapterError.value||pagingError.value){stopAutoScroll('自动滚屏已暂停');return}
  const elapsed=autoTimestamp?now-autoTimestamp:0;autoTimestamp=now
  if(!restoring&&!loadingChapter.value){
    const d=autoScrollDelta(state.value.settings.autoScrollSpeed,elapsed,autoRemainder);autoRemainder=d.remainder
    if(d.pixels)target.scrollTop+=d.pixels
    if(target.scrollHeight-target.clientHeight-target.scrollTop<=2){
      const last=renderIndices.value[renderIndices.value.length-1]??chapterIndex.value
      if(!state.value.settings.continuous||last>=b.chapters.length-1){stopAutoScroll('已到阅读末尾，自动滚屏暂停');return}
      if(!paging.value)void loadAdjacent(1).then(ok=>{if(!ok&&autoScrolling.value&&!paging.value)stopAutoScroll('当前章节无法继续预载，自动滚屏暂停')})
    }
  }
  autoFrame=requestAnimationFrame(tickAutoScroll)
}
function toggleAutoScroll(){
  if(autoScrolling.value){stopAutoScroll();return}
  if(!book.value||screen.value!=='reader'||loadingChapter.value||chapterError.value||document.hidden)return
  autoScrolling.value=true;autoTimestamp=0;autoRemainder=0
  autoFrame=requestAnimationFrame(tickAutoScroll)
}
function stopOnBlur(){stopAutoScroll('窗口失焦，自动滚屏暂停')}
function onVisibility(){if(document.hidden)stopAutoScroll('已离开阅读窗口，自动滚屏暂停')}
async function chooseBook(b: Book, id?: string, keep = true,recordSession=true) {
  if(book.value!==b||screen.value!=='reader'){updateScroll(false);finishHistory()}
  stopAutoScroll()
  const generation = ++selectionGeneration
  screen.value = 'reader'
  state.value.activeBookId = b.id
  b.lastReadAt = Date.now()
  const c = b.chapters.find(ch => ch.id === (id || b.position.chapterId)) ?? b.chapters[0]
  if (!c) return
  if (!keep || b.position.chapterId !== c.id) b.position = { chapterId: c.id, ratio: 0, anchor:'section' }
  const index=b.chapters.findIndex(ch=>ch.id===c.id)
  renderIndices.value=[index];paging.value=false;pagingError.value='';chapterError.value=''
  if (state.value.settings.layout !== 'workbench') tab.value = 'library'
  loadingChapter.value = true
  try {
    await ensureChapterText(b,index)
    if(generation!==selectionGeneration)return
    // When restoring near the end of a chapter, the following section must be
    // present before calculating the anchor or the viewport would clamp early.
    if(state.value.settings.continuous&&(b.position.anchor==='section'||b.position.anchor==='text')&&b.position.ratio>.65&&index+1<b.chapters.length){
      try{
        await ensureChapterText(b,index+1)
        if(generation!==selectionGeneration)return
        renderIndices.value=[index,index+1]
      }catch(e){
        if(generation!==selectionGeneration)return
        pagingError.value='下一章未加载：'+String(e instanceof Error?e.message:e)
      }
    }
    loadingChapter.value=false
    if(recordSession)startHistory(b)
    await restoreScroll(b.position,generation)
    if(generation===selectionGeneration){evictBodies();void fillShortReader(generation)}
  } catch (e) {
    if (generation === selectionGeneration) chapterError.value = String(e instanceof Error ? e.message : e)
  } finally {
    if (generation === selectionGeneration){loadingChapter.value = false;queueReading(b)}
  }
}
async function showShelf() {
  if(phoneMode.value&&!await exitPhone())return
  finishHistory();stopAutoScroll();selectionGeneration++
  screen.value = 'shelf'; loadingChapter.value = false; chapterError.value = '';paging.value=false;pagingError.value='';renderIndices.value=[]
  evictBodies();flushReading()
}
async function openWorkspace(nextTab: Tab) {
  if(phoneMode.value&&!await exitPhone())return
  const b = book.value
  if(state.value.settings.layout!=='workbench'){state.value.settings.layout = 'workbench';persist()}
  screen.value = 'reader'; tab.value = nextTab
  if (b) await chooseBook(b,undefined,true,nextTab==='library')
}
function openFromShelf(b: Book) {
  tab.value = 'library'
  void chooseBook(b)
}
function openHistory(entry:ReadingHistoryEntry){
  const b=state.value.books.find(x=>x.id===entry.bookId)
  if(!b||!canOpenHistory(entry,b)){status.value='历史位置已失效（书籍或来源已变更）';return}
  b.position={...entry.position};tab.value='library';void chooseBook(b,entry.position.chapterId)
}
function clearHistory(){
  if(!window.confirm('清除本地阅读历史？书架、当前进度及书签不受影响。'))return
  state.value.history=[];activeHistoryId='';persist()
}
function move(delta: number) {
  const b = book.value, next = b?.chapters[chapterIndex.value + delta]
  if (b && next) void chooseBook(b, next.id, false)
}
function onScroll(){
  if(scrollFrame)return
  const generation=selectionGeneration
  scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;if(generation===selectionGeneration)updateScroll()})
}
function updateScroll(prefetch=true) {
  if (backupBusy.value || updateBusy.value || restoring || loadingChapter.value || !reader.value || !book.value || chapterError.value) return
  const target=reader.value,b=book.value
  const position=locateReadingPosition(readMetrics(),target.scrollTop+8)
  if(position){
    const id=b.chapters[position.index]?.id
    if(id){
      if(b.position.chapterId!==id)b.lastReadAt=Date.now()
      const offset=captureTextOffset(target,position.index)
      b.position=offset===undefined?{chapterId:id,ratio:position.ratio,anchor:'section'}:{chapterId:id,ratio:position.ratio,anchor:'text',offset}
      queueReading(b)
    }
  }
  if(!prefetch||!state.value.settings.continuous)return
  const remaining=target.scrollHeight-target.clientHeight-target.scrollTop
  if(remaining<Math.max(480,target.clientHeight*2.5))void loadAdjacent(1)
  else if(target.scrollTop<80)void loadAdjacent(-1)
}
function onReaderWheel(event:WheelEvent){
  stopAutoScroll()
  const target=reader.value
  if(!target||!state.value.settings.continuous||restoring)return
  if(event.deltaY>0&&target.scrollHeight-target.clientHeight-target.scrollTop<100)void loadAdjacent(1)
  if(event.deltaY<0&&target.scrollTop<80)void loadAdjacent(-1)
}
async function toggleContinuous(){
  const b=book.value
  state.value.settings.continuous=!state.value.settings.continuous
  if(b)await chooseBook(b)
  persist()
}
async function addTxt(event: Event) {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]; input.value = ''
  if (!files.length) return
  busy.value = true
  let added = 0; const failures: string[] = []
  try {
    for (const file of files) {
      try {
        const b = /\.epub$/i.test(file.name)?await importEpub(file):await importTxt(file)
        ensureSnapshotCapacity({...state.value,books:[...state.value.books,b]})
        state.value.books.push(b); added++
      } catch (e) { failures.push(file.name + ': ' + String(e instanceof Error ? e.message : e)) }
    }
    if (added) {
      tab.value = 'library'
      // Importing from the shelf leaves newly added books there for selection.
      if (screen.value === 'reader') await chooseBook(state.value.books[state.value.books.length - 1]!)
    }
    status.value = '已导入 ' + added + ' 本' + (failures.length ? '；' + failures.join('；') : '')
  } finally { busy.value = false; persist() }
}
async function addSources(event: Event) {
  const input = event.target as HTMLInputElement; const files = [...(input.files ?? [])]; input.value = ''
  if (!files.length||maintenance.value) return
  busy.value = true
  try {
    let map = new Map(state.value.sources.map(s => [s.id, s])); let imported = 0, rejected = 0, duplicate = 0, replaced=0
    const failures: string[] = []
    for (const file of files) {
      try {
        status.value='正在后台解析 '+file.name
        const parsed = await importSourceFile(file)
        const candidate=new Map(map);let added=0,existing=0,updated=0
        for(const source of parsed.sources){
          const old=candidate.get(source.id)
          if(old){
            if(duplicatePolicy.value==='skip'){existing++;continue}
            // Preserve the operator's enabled/disabled decision; reset stale health.
            candidate.set(source.id,{...source,enabled:old.enabled&&!source.problems.length});updated++;continue
          }
          candidate.set(source.id,source);added++
        }
        ensureSnapshotCapacity({...state.value,sources:[...candidate.values()]})
        map=candidate;imported+=added;replaced+=updated;duplicate+=existing+parsed.duplicates;rejected+=parsed.rejected
      }catch(e){failures.push(file.name+': '+String(e instanceof Error?e.message:e))}
    }
    state.value.sources = [...map.values()]; tab.value = 'sources'
    if (screen.value === 'shelf') await openWorkspace('sources')
    status.value = '新增 ' + imported + ' 个，更新 '+replaced+' 个，跳过重复 ' + duplicate + ' 个，无效 ' + rejected + ' 个。不兼容规则保留但默认禁用。' + failures.join('；')
  } finally { busy.value = false; persist() }
}
function recordHealth(source:Source,started:number,found:SearchResult[]|undefined,error?:unknown){
  if(currentSource(source.id)!==source)return
  source.health={checkedAt:Date.now(),durationMs:Math.max(0,Math.round(performance.now()-started)),
    outcome:found?(found.length?'result':'empty'):'error',count:found?.length??0,
    category:error===undefined?undefined:failureCategory(error),message:error===undefined?undefined:String(error instanceof Error?error.message:error).slice(0,300)}
}
function bulkEnable(enabled:boolean){
  const selection=[...compatibleFiltered.value]
  for(const s of selection)s.enabled=enabled
  status.value=(enabled?'启用':'停用')+'当前筛选的 '+selection.length+' 个静态兼容书源'
  persist()
}
async function batchHealth(){
  const key=testKeyword.value.trim()
  if(!key){status.value='请输入测试关键词';return}
  if(editorBusy())return
  const candidates=compatibleFiltered.value.slice(0,30)
  if(!candidates.length)return
  if(!window.confirm('检查当前筛选前 '+candidates.length+' 个兼容源的公开搜索响应？不会自动启用或下载正文。请只测试有权访问的书源。'))return
  const g=startMaintenance('书源健康检测');if(!g)return
  healthDone.value=healthPassed.value=healthEmpty.value=healthFailed.value=0;healthTotal.value=candidates.length
  let index=0
  const active=()=>g===maintenanceGeneration
  async function worker(){
    while(active()&&index<candidates.length){
      const source=candidates[index++]!,start=performance.now()
      try{
        const found=await searchSource({...source,enabled:true},key,(o,u,r)=>fetchHtml(o,u,r,active))
        if(active()&&currentSource(source.id)===source){recordHealth(source,start,found);if(found.length)healthPassed.value++;else healthEmpty.value++}
      }catch(e){if(active()&&currentSource(source.id)===source){recordHealth(source,start,undefined,e);healthFailed.value++}}
      finally{if(active())healthDone.value++}
    }
  }
  try{
    await Promise.all(Array.from({length:Math.min(2,candidates.length)},worker))
    if(active())status.value='书源检测：有结果 '+healthPassed.value+'，无结果 '+healthEmpty.value+'，失败 '+healthFailed.value+'（仅搜索）'
  }finally{finishMaintenance(g)}
}
async function testSource(source:Source){
  const key=testKeyword.value.trim()
  if(!key){status.value='请输入单源测试关键词';return}
  if(source.problems.length||editorBusy())return
  testingSourceId.value=source.id;diagnosticSourceId.value=source.id;diagnosticResults.value=[]
  const started=performance.now()
  try{
    const found=await searchSource({...source,enabled:true},key,fetchHtml)
    recordHealth(source,started,found);diagnosticResults.value=found.slice(0,20)
    status.value=source.name+'：搜索返回 '+found.length+' 条；未验证详情和正文'
  }catch(e){
    recordHealth(source,started,undefined,e)
    status.value=source.name+'：搜索失败 '+String(e instanceof Error?e.message:e)
  }finally{testingSourceId.value='';persist()}
}


function togglePureScript(source:Source){
  if(editorBusy()||!sourceHasPureScript(source.raw))return
  const allow=!source.scriptAllowed
  if(allow&&!window.confirm('仅允许这个书源的纯 JS 在隔离沙箱中运行？沙箱无 Java、文件、网络或系统接口，设有时间和内存限制，复杂规则仍可能失败。'))return
  const candidate=recheckSource({...source,scriptAllowed:allow,health:undefined,diagnostic:undefined})
  state.value.sources=state.value.sources.map(s=>s===source?candidate:s)
  diagnosticResults.value=[];diagnosticSourceId.value=''
  status.value=allow?'已允许此书源的纯 JS；若静态检查通过，可手动启用书源':'已撤回此书源的 JS 权限'
  persist()
}


async function inspectUpdate(){
  if(updateBusy.value)return
  updateBusy.value=true;updateInfo.value=undefined;updateMessage.value='正在检查签名发布…'
  try{updateInfo.value=await checkUpdate();updateMessage.value=updateInfo.value.message}
  catch(e){updateMessage.value='更新检查失败：'+String(e instanceof Error?e.message:e)}
  finally{updateBusy.value=false}
}
async function installUpdate(){
  const info=updateInfo.value
  if(!info||info.status!=='available'||updateBusy.value||editorBusy()||loadingChapter.value||paging.value||pendingChapterLoads.size)return
  if(!window.confirm('更新到 '+info.version+'？将先完整保存阅读数据，下载并验签，退出并替换当前 zread.exe。建议先导出本地备份。旧 EXE 将保留在更新目录内。'))return
  stopAutoScroll();updateBusy.value=true;updateMessage.value='正在保存当前数据…'
  try{
    finishHistory();persist()
    for(let i=0;writing&&i<150;i++)await new Promise(resolve=>setTimeout(resolve,100))
    if(writing||snapshotFailed||savingError.value)throw new Error('当前数据未安全保存，已取消更新')
    updateMessage.value='正在下载并复核签名；完成后将重启程序。'
    await applyUpdate(info)
  }catch(e){updateMessage.value='更新未完成：'+String(e instanceof Error?e.message:e)}
  finally{updateBusy.value=false}
}
function openBackup(){
  if(editorBusy()||loadingChapter.value||paging.value)return
  stopAutoScroll();backupStatus.value='';backupPreview.value=undefined;showBackup.value=true
}
async function exportFullBackup(){
  if(backupBusy.value)return
  backupBusy.value=true
  try{
    const current=book.value
    const books:Book[]=[]
    const total=state.value.books.length
    for(const b of state.value.books){
      const retrieved=new Map<string,string>()
      for(const batch of backupBodyBatches(b.chapters)){
        const texts=await loadChapterBodies(b,batch)
        if(texts.length!==batch.length||texts.some(t=>t===undefined))throw new Error('备份中发现正文缓存缺失，未生成不完整备份')
        batch.forEach((c,i)=>retrieved.set(c.id,texts[i]!))
      }
      const chapters:Chapter[]=b.chapters.map(c=>{
        const {cached,cachedBytes,...meta}=c
        const text=c.text??retrieved.get(c.id)
        if(cached&&text===undefined)throw new Error('备份中发现正文缓存缺失，未生成不完整备份')
        return {...meta,text}
      })
      books.push({...b,chapters})
      backupStatus.value='读取备份正文 '+books.length+'/'+total+' 本'
    }
    const snapshot={...state.value,books,history:current&&activeHistoryId?updateHistory(state.value.history,activeHistoryId,current):state.value.history}
    downloadLocalJson('ZRead-backup-'+new Date().toISOString().slice(0,10)+'.json',createBackup(snapshot))
    backupStatus.value='已发起本地备份文件下载，请检查保存位置。'
  }catch(e){backupStatus.value=String(e instanceof Error?e.message:e)}
  finally{backupBusy.value=false}
}
function exportSources(){
  if(backupBusy.value)return
  try{downloadLocalJson('ZRead-sources-'+new Date().toISOString().slice(0,10)+'.json',sourceExport(state.value.sources));backupStatus.value='已发起本地书源 JSON 下载。'}
  catch(e){backupStatus.value=String(e)}
}
async function previewBackup(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
  if(!file||backupBusy.value)return
  backupBusy.value=true;backupPreview.value=undefined;backupStatus.value='正在后台验证备份…'
  try{backupPreview.value=await readBackupFile(file);backupStatus.value='结构与容量验证通过，尚未替换当前数据。'}
  catch(e){backupStatus.value=String(e instanceof Error?e.message:e)}
  finally{backupBusy.value=false}
}
async function restoreBackup(){
  const candidate=backupPreview.value
  if(!candidate||backupBusy.value||editorBusy()||loadingChapter.value||paging.value||pendingChapterLoads.size)return
  if(!window.confirm('恢复将完整替换当前书架、书源、进度与历史。确认已保存当前备份？（不会修改原始 TXT/EPUB 文件）'))return
  stopAutoScroll();backupBusy.value=true
  try{
    // Drain older mutations before replacing the durable state. Leave the
    // live Vue state intact if the replacement transaction fails.
    persist()
    for(let i=0;writing&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,100))
    if(writing||snapshotFailed||savingError.value)throw new Error('当前数据尚未安全保存，取消恢复')
    await saveState(JSON.stringify(candidate))
    selectionGeneration++;searchGeneration++;maintenanceGeneration++;textGeneration++
    pendingReadings.clear();activeHistoryId='';switchCandidates.value=[];switchFor.value='';diagnosticResults.value=[];diagnosticSourceId.value=''
    state.value=candidate;screen.value='shelf';tab.value='library';markBodyRefs(captureBodyRefs());renderIndices.value=[];results.value=[];textMatches.value=[];chapterError.value='';pagingError.value=''
    backupPreview.value=undefined;backupStatus.value='恢复成功，原书源 JS 授权已清除，须重新确认。';status.value='已恢复备份'
  }catch(e){backupStatus.value=String(e instanceof Error?e.message:e)}
  finally{backupBusy.value=false}
}

function editorBusy(){return !!testingSourceId.value||searching.value||!!maintenance.value||busy.value}
function openSourceEditor(source?:Source){
  if(editorBusy())return
  editingId.value=source?.id||'';editorJson.value=source?sourceEditorText(source):newSourceTemplate()
  editorMessage.value='';editorProblems.value=[];editingSource.value=true
}
function checkEdited(save=false){
  if(editorBusy())return
  try{
    const original=editingId.value?currentSource(editingId.value):undefined
    if(editingId.value&&!original)throw new Error('书源已移除')
    const candidate=parseEditedSource(editorJson.value,original)
    if(!original&&currentSource(candidate.id))throw new Error('该地址书源已存在，请编辑原书源')
    editorProblems.value=candidate.problems
    editorMessage.value=candidate.problems.length?'有 '+candidate.problems.length+' 个静态兼容问题；保存后保持禁用':'静态规则检查通过（不代表实际在线可用）'
    if(!save)return
    const sources=original?state.value.sources.map(s=>s===original?candidate:s):[...state.value.sources,candidate]
    ensureSnapshotCapacity({...state.value,sources})
    state.value.sources=sources
    if(diagnosticSourceId.value===candidate.id){diagnosticResults.value=[];diagnosticSourceId.value=''}
    editingSource.value=false;status.value='已保存书源 '+candidate.name;persist()
  }catch(e){editorProblems.value=[];editorMessage.value=String(e instanceof Error?e.message:e)}
}
async function testFullChain(source:Source,result:SearchResult){
  if(editorBusy()||source.problems.length||diagnosticSourceId.value!==source.id)return
  testingSourceId.value=source.id
  try{
    const diagnostic=await diagnoseSource(source,result,fetchHtml)
    if(currentSource(source.id)!==source)return
    source.diagnostic=diagnostic
    status.value=source.name+'：'+(diagnostic.stages.every(s=>s.outcome==='ok')?'详情、目录、正文通过':'链路检测发现问题')
  }finally{testingSourceId.value='';persist()}
}
async function search() {
  const word = query.value.trim(); if (!word||maintenance.value) return
  const active=scopedSearchSources(state.value.sources,searchGroup.value,searchLimit.value)
  if (!active.length) { status.value = '当前范围没有启用的静态兼容书源'; return }
  const generation = ++searchGeneration
  results.value = []; errors.value = []; searching.value = true; tab.value = 'search';searchPage.value=1
  searchDone.value=0;searchTotal.value=active.length;searchCapped.value=false
  let index = 0
  async function worker() {
    while (generation === searchGeneration && !searchCapped.value && index < active.length) {
      const src = active[index++]!,started=performance.now()
      try {
        const found = await searchSourcePages(src,word,(o,u,r)=>fetchHtml(o,u,r,()=>generation===searchGeneration&&!searchCapped.value),pagesPerSource.value,()=>generation===searchGeneration&&!searchCapped.value)
        if(generation===searchGeneration){
          const available=3000-results.value.length
          results.value.push(...found.results.slice(0,available))
          if(results.value.length>=3000)searchCapped.value=true
          if(found.warning)errors.value.push(src.name+': '+found.warning)
          if(found.pages)recordHealth(src,started,found.results)
        }
      }catch(e){
        if(generation===searchGeneration&&!searchCapped.value){errors.value.push(src.name + ': ' + String(e instanceof Error ? e.message : e));recordHealth(src,started,undefined,e)}
      }finally{if(generation===searchGeneration)searchDone.value++}
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, active.length) }, worker))
  if (generation === searchGeneration) { searching.value = false; status.value = (searchCapped.value?'达到 3000 条结果上限，已停止剩余搜索，共 ':'搜索完成，共 ') + groupedResults.value.length + ' 组结果';persist() }
}
function cancelSearch() { searchGeneration++; searching.value = false; status.value = '停止剩余搜索，已发请求的迟到结果不会加入书架';persist() }
async function addOnline(result: SearchResult) {
  const src = currentSource(result.sourceId); if (!src||maintenance.value) return
  const existing = state.value.books.find(b => b.kind === 'online' && b.sourceId === src.id && b.url === result.url)
  if (existing) { tab.value = 'library'; await chooseBook(existing); return }
  busy.value = true
  try {
    const loaded = await openOnlineBook(src, result, fetchHtml)
    ensureSnapshotCapacity({...state.value,books:[...state.value.books,loaded]})
    state.value.books.push(loaded); tab.value = 'library'; await chooseBook(state.value.books[state.value.books.length - 1]!)
    status.value = '已加入书架'
  } catch (e) { message(e) } finally { busy.value = false; persist() }
}

function startMaintenance(label:string){
  if(maintenance.value||busy.value||searching.value||testingSourceId.value||backupBusy.value||updateBusy.value)return 0
  maintenance.value=label;maintenanceError.value='';return ++maintenanceGeneration
}
function stopMaintenance(){
  maintenanceGeneration++;maintenance.value='';status.value='停止后续操作，已保存的缓存保留；在途请求可能完成'
}
function stillCurrent(b:Book,g:number,src?:Source){
  return g===maintenanceGeneration&&state.value.books.includes(b)&&(!src||currentSource(src.id)===src)
}
function finishMaintenance(g:number){if(g===maintenanceGeneration){maintenance.value='';persist()}}
function maintenanceFailure(g:number,e:unknown){
  if(g===maintenanceGeneration)maintenanceError.value=e instanceof Error?e.message:String(e)
}
async function refreshCurrent(){
  const b=book.value;if(!b||b.kind!=='online')return
  const src=currentSource(b.sourceId);if(!src||!b.url){maintenanceError.value='书源不存在';return}
  const g=startMaintenance('刷新目录');if(!g)return
  try{
    const next=await openOnlineBook(src,{sourceId:src.id,title:b.title,author:b.author,url:b.url},fetchHtml)
    if(!stillCurrent(b,g,src))return
    const merged=refreshDirectory(b,next)
    ensureSnapshotCapacity({...state.value,books:state.value.books.map(x=>x===b?{...b,chapters:merged.chapters}:x)})
    b.chapters=merged.chapters; b.author=b.author||next.author
    status.value=merged.added?'目录新增 '+merged.added+' 章，阅读位置和旧缓存已保留':'目录已是最新'
    if(merged.added&&book.value===b&&screen.value==='reader')void fillShortReader(selectionGeneration)
  }catch(e){maintenanceFailure(g,e)}finally{finishMaintenance(g)}
}
async function findSwitchSources(){
  const current=book.value;if(!current||current.kind!=='online')return
  const b:Book=current
  if(!b.author.trim()){maintenanceError.value='原书作者未知，无法安全确认换源书籍身份';return}
  const g=startMaintenance('查找换源');if(!g)return
  switchFor.value=b.id;switchCandidates.value=[];switchChecked.value=0
  const sources=scopedSearchSources(state.value.sources,ALL_GROUPS,0).filter(s=>s.id!==b.sourceId).slice(0,100)
  switchTotal.value=sources.length
  let index=0
  async function worker(){
    while(stillCurrent(b,g)&&index<sources.length){
      const source=sources[index++]!
      try{
        const found=await searchSource(source,b.title,(o,u,r)=>fetchHtml(o,u,r,()=>stillCurrent(b,g,source)))
        if(stillCurrent(b,g,source))switchCandidates.value.push(...found.filter(r=>matchesKnownBook(b,r)))
      }catch{/* A failing alternative does not change the current source. */}
      finally{if(stillCurrent(b,g))switchChecked.value++}
    }
  }
  try{
    await Promise.all(Array.from({length:Math.min(3,sources.length)},worker))
    if(stillCurrent(b,g))status.value='找到 '+switchCandidates.value.length+' 个同名同作者候选，选择后校验目录'
  }finally{finishMaintenance(g)}
}
async function changeSource(result:SearchResult){
  const b=book.value,src=currentSource(result.sourceId)
  if(!b||switchFor.value!==b.id||!src||!matchesKnownBook(b,result))return
  const g=startMaintenance('校验换源');if(!g)return
  try{
    const next=await openOnlineBook(src,result,fetchHtml)
    if(!stillCurrent(b,g,src)||book.value!==b)return
    const replacement=switchBookSource(b,next)
    const current=b.position.chapterId,index=replacement.chapters.findIndex(c=>c.id===replacement.position.chapterId)
    const c=replacement.chapters[index]!
    c.text=await loadChapter(src,c,fetchHtml,replacement.chapters[index+1]?.url,replacement.chapters.flatMap(c=>c.url?[c.url]:[]))
    if(!stillCurrent(b,g,src)||book.value!==b||b.position.chapterId!==current)return
    if(!window.confirm('已匹配当前章节，换源后从该章开头阅读，书签也定位到匹配章节开头。旧源缓存将被清除，确定换源？'))return
    const duplicate=state.value.books.some(x=>x.id!==b.id&&x.sourceId===replacement.sourceId&&x.url===replacement.url)
    if(duplicate)throw new Error('书架已有这个来源的书籍，避免重复覆盖')
    ensureSnapshotCapacity({...state.value,books:state.value.books.map(x=>x===b?replacement:x)})
    finishHistory();const i=state.value.books.indexOf(b);state.value.books[i]=replacement
    switchCandidates.value=[];switchFor.value='';textGeneration++;textMatches.value=[];textFor.value='';textSearching.value=false
    await chooseBook(state.value.books[i]!)
    status.value='换源成功，已匹配原章节；未混用旧正文'
  }catch(e){maintenanceFailure(g,e)}finally{finishMaintenance(g)}
}
async function flushCacheWrites(){
  persist()
  for(let i=0;writing&&i<300;i++)await new Promise(resolve=>setTimeout(resolve,100))
  if(writing||snapshotFailed||savingError.value)throw new Error('缓存未安全写入，请检查本地存储；已停止剩余任务')
}
async function downloadCache(){
  const b=book.value;if(!b||b.kind!=='online')return
  const src=currentSource(b.sourceId);if(!src||!src.enabled||src.problems.length){maintenanceError.value='书源不可用，已缓存章节仍可离线阅读';return}
  const start=cacheMode.value==='current'?undefined:cacheMode.value==='all'?0:cacheFrom.value-1
  const end=cacheMode.value==='range'?cacheTo.value-1:undefined
  const targets=cacheTargets(b,cacheLimit.value,start,end)
  if(!targets.length){status.value='所选范围没有待缓存章节';return}
  if(!window.confirm('缓存所选范围 '+targets.length+' 个缺失章节？仅访问现有书源，已缓存章节不会重复获取。'))return
  const g=startMaintenance('缓存章节');if(!g)return
  cacheDone.value=cacheFailed.value=0;cacheIssues.value=[];cacheTotal.value=targets.length
  const loaded:Chapter[]=[]
  const active=()=>stillCurrent(b,g,src)
  const flush=async()=>{
    if(!loaded.length)return
    await flushCacheWrites()
    if(!active())return
    const count=loaded.filter(c=>c.cached===true).length
    if(count!==loaded.length)throw Error('缓存写入确认不完整')
    cacheDone.value+=count;loaded.length=0
  }
  try{
    for(const i of targets){
      if(!active())break
      try{
        await ensureChapterText(b,i)
        if(!active())break
        loaded.push(b.chapters[i]!)
      }catch(e){
        if(!active())break
        const msg=String(e instanceof Error?e.message:e)
        if(/192 MiB|保存失败|存储|缓存身份/.test(msg))throw e
        cacheFailed.value++;if(cacheIssues.value.length<20)cacheIssues.value.push(b.chapters[i]!.title+'：'+msg)
      }
      if(loaded.length>=8)await flush()
      // Stop on consecutive rate-limit/access restriction rather than hammering.
      if(cacheIssues.value.length&&/HTTP (401|403|429)\b/.test(cacheIssues.value.at(-1)!))break
    }
    if(active()){await flush();if(active())status.value='缓存已确认写入 '+cacheDone.value+' 章；失败 '+cacheFailed.value+' 章，未缓存章节可稍后重试'}
  }catch(e){maintenanceFailure(g,e)}finally{finishMaintenance(g)}
}
function clearCache(){
  const b=book.value;if(!b||b.kind!=='online'||maintenance.value||loadingChapter.value||paging.value)return
  if([...pendingChapterLoads.keys()].some(key=>key.startsWith(b.id+'::'))){maintenanceError.value='仍有章节请求在途，请完成后再清理';return}
  const keep=new Set(visibleChapters.value.map(x=>x.c.id));keep.add(b.position.chapterId)
  if(!window.confirm('清除该在线书籍的其他本地正文缓存？当前可见章节保留。'))return
  status.value='已清除 '+clearOnlineCache(b,keep)+' 章缓存';persist()
}


function setBookGroup(b:Book,value:string){
  b.group=value.trim().slice(0,80);persist()
}
function addBookmark(){
  const b=book.value;if(!b||loadingChapter.value||chapterError.value)return
  try{
    const mark=makeBookmark(b,bookmarkLabel.value)
    const bookmarks=[...(b.bookmarks??[]),mark]
    ensureSnapshotCapacity({...state.value,books:state.value.books.map(x=>x===b?{...b,bookmarks}:x)})
    b.bookmarks=bookmarks;bookmarkLabel.value='';status.value='已添加书签';persist()
  }catch(e){message(e)}
}
function removeBookmark(mark:Bookmark){
  const b=book.value;if(!b)return
  b.bookmarks=(b.bookmarks??[]).filter(m=>m.id!==mark.id);persist()
}
async function openBookmark(mark:Bookmark){
  const b=book.value;if(!b||!b.chapters.some(c=>c.id===mark.position.chapterId))return
  b.position={...mark.position}
  await chooseBook(b,mark.position.chapterId)
}
async function findText(){
  const b=book.value,q=textQuery.value.trim();if(!b||!q)return
  const g=++textGeneration;textSearching.value=true;textMatches.value=[];textFor.value=b.id;textFindStatus.value='正在搜索正文…'
  const active=()=>g===textGeneration&&book.value===b
  try{
    const result=await searchCachedText(b,q,active,c=>loadChapterBody(b,c))
    if(active()){textMatches.value=result.matches;textFindStatus.value=(result.limited?'显示前 ':'找到 ')+result.matches.length+' 处匹配 · 已检索 '+result.cached+'/'+b.chapters.length+' 章'}
  }catch(e){if(active())textFindStatus.value=String(e)}
  finally{if(active())textSearching.value=false}
}
function cancelText(){textGeneration++;textSearching.value=false;textFindStatus.value='已取消搜索'}
async function openTextMatch(match:TextMatch){
  const b=book.value;if(!b||b.id!==textFor.value)return
  const c=b.chapters.find(c=>c.id===match.chapterId)
  if(c?.cached&&c.text===undefined){
    try{const body=await loadChapterBody(b,c);if(body===undefined){textFindStatus.value='缓存已变化，请重新搜索';return};c.text=body;loadedBodies.set(c,b)}catch(e){textFindStatus.value=String(e);return}
  }
  if(c?.text===undefined||c.text.slice(match.offset,match.offset+match.length)!==match.matched){textFindStatus.value='缓存已变化，请重新搜索';return}
  await chooseBook(b,c.id,false)
  if(book.value!==b||chapter.value?.id!==c.id||chapterError.value)return
  await nextTick()
  const target=reader.value,el=target?.querySelector<HTMLElement>('.reader-chapter[data-chapter-index="'+chapterIndex.value+'"] .text')
  const node=el?.firstChild
  if(!target||!node||node.nodeType!==Node.TEXT_NODE||match.offset+match.length>(node.textContent?.length??0))return
  const range=document.createRange()
  range.setStart(node,match.offset);range.setEnd(node,match.offset+match.length)
  // Use DOM geometry rather than approximating by number of characters.
  const rect=range.getBoundingClientRect()
  target.scrollTop+=rect.top-target.getBoundingClientRect().top-14
  onScroll()
}

function deleteBook(b: Book) {
  if(maintenance.value)return
  if (!window.confirm('从 ZRead 书架移除《' + b.title + '》及本地缓存？原始 TXT/EPUB 文件不受影响。')) return
  const wasActive = state.value.activeBookId === b.id
  if(wasActive){finishHistory();stopAutoScroll()}
  state.value.history=state.value.history.filter(h=>h.bookId!==b.id)
  state.value.books = state.value.books.filter(x => x.id !== b.id)
  if (wasActive) {
    selectionGeneration++; state.value.activeBookId = ''; loadingChapter.value = false; chapterError.value = '';renderIndices.value=[];paging.value=false;pagingError.value=''
    if (screen.value === 'reader' && state.value.books[0]) void chooseBook(state.value.books[0])
  }
  persist()
}
function deleteSource(src: Source) {
  if(editorBusy())return
  if (!window.confirm('移除书源？由它添加的书籍及已缓存章节会保留。')) return
  state.value.sources = state.value.sources.filter(s => s.id !== src.id); persist()
}
async function setLayout(layout: Layout) {
  if(phoneMode.value&&!await exitPhone())return
  updateScroll(false)
  const position=book.value?.position
  state.value.settings.layout = layout
  if(position)await restoreScroll(position)
  persist()
}
function requestedPhoneSize(){return {width:state.value.settings.phoneWidth,height:state.value.settings.phoneHeight}}
async function enterPhone(){
  if(phoneBusy.value||phoneMode.value||!book.value||loadingChapter.value||paging.value)return
  updateScroll(false)
  const position={...book.value.position},generation=selectionGeneration
  phoneBusy.value=true;restoring=true;stopAutoScroll()
  try{
    phoneController??=nativePhoneWindow()
    phonePreview.value=!phoneController
    phoneActual.value=phoneController?await phoneController.enter(requestedPhoneSize(),state.value.settings.phonePosition):requestedPhoneSize()
    phoneMode.value=true
    status.value='手机阅读 '+phoneActual.value.width+' × '+phoneActual.value.height+'，Esc 恢复窗口'
    if(generation===selectionGeneration)await restoreScroll(position,generation)
  }catch(e){
    phoneMode.value=phoneController?.active===true
    status.value='切换手机窗口失败：'+String(e instanceof Error?e.message:e)
    if(generation===selectionGeneration)await restoreScroll(position,generation)
  }finally{phoneBusy.value=false;restoring=false}
}
async function exitPhone():Promise<boolean>{
  if(!phoneMode.value)return true
  if(phoneBusy.value)return false
  updateScroll(false)
  const position=book.value?.position,generation=selectionGeneration
  phoneBusy.value=true;restoring=true;stopAutoScroll()
  try{
    if(phoneController)state.value.settings.phonePosition=normalizePhonePosition(await phoneController.location())
    await phoneController?.restore();phoneMode.value=false;phoneActual.value=undefined;phonePreview.value=false
    if(position&&generation===selectionGeneration)await restoreScroll(position,generation)
    status.value='已恢复原窗口';persist();return true
  }catch(e){status.value='恢复窗口失败，可重试：'+String(e instanceof Error?e.message:e);return false}
  finally{phoneBusy.value=false;restoring=false}
}
async function resizePhone(){
  if(!phoneMode.value||phoneBusy.value)return
  const position=book.value?.position,generation=selectionGeneration
  phoneBusy.value=true;restoring=true;stopAutoScroll()
  try{
    phoneActual.value=phoneController?await phoneController.resize(requestedPhoneSize()):requestedPhoneSize()
    status.value='手机阅读 '+phoneActual.value.width+' × '+phoneActual.value.height
    if(position&&generation===selectionGeneration)await restoreScroll(position,generation)
  }catch(e){status.value='调整手机尺寸失败：'+String(e instanceof Error?e.message:e)}
  finally{phoneBusy.value=false;restoring=false}
}
async function changeSettings(patch:Partial<ReaderSettings>){
  updateScroll(false)
  const position=book.value?.position
  state.value.settings=normalizeReaderSettings({...state.value.settings,...patch})
  if(phoneMode.value&&(patch.phoneWidth!==undefined||patch.phoneHeight!==undefined))await resizePhone()
  else if(position&&screen.value==='reader')await restoreScroll(position)
  persist()
}
function pageScroll(direction:1|-1){
  stopAutoScroll()
  const target=reader.value
  if(!target)return
  target.scrollBy({top:direction*Math.max(40,target.clientHeight-48),behavior:'auto'})
  if(state.value.settings.continuous){
    if(direction===1&&target.scrollHeight-target.clientHeight-target.scrollTop<100)void loadAdjacent(1)
    if(direction===-1&&target.scrollTop<80)void loadAdjacent(-1)
  }
}
function keyboard(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  if(screen.value!=='reader')return
  if(showAbout.value){if(e.key==='Escape'&&!updateBusy.value)showAbout.value=false;return}
  if(showBackup.value){if(e.key==='Escape'&&!backupBusy.value)showBackup.value=false;return}
  if(e.key==='Escape'&&editingSource.value){e.preventDefault();editingSource.value=false;return}
  if(e.key==='Escape'&&showSettings.value){e.preventDefault();showSettings.value=false;return}
  if(e.key==='Escape'&&phoneMode.value){e.preventDefault();void exitPhone();return}
  if(phoneBusy.value)return
  if(e.key==='Escape'&&state.value.settings.layout!=='workbench'){void setLayout('workbench');return}
  if(t?.matches('input,textarea,select,[contenteditable="true"]')||!state.value.settings.shortcuts)return
  if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='f'){e.preventDefault();void openWorkspace('find').then(()=>nextTick()).then(()=>findInput.value?.focus());return}
  if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='b'){e.preventDefault();void setLayout(state.value.settings.layout==='workbench'?'compact':'workbench');return}
  if(!e.ctrlKey&&!e.altKey&&(e.key==='PageDown'||e.key==='PageUp')){e.preventDefault();pageScroll(e.key==='PageDown'?1:-1);return}
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); move(-1) }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); move(1) }

}
onMounted(async () => {
  try { state.value = await loadState(); ready.value = true
  } catch (e) { fatal.value = '读取本地数据失败，已暂停写入以保护原数据：' + String(e) }
  window.addEventListener('keydown', keyboard)
  document.addEventListener('visibilitychange',onVisibility)
  window.addEventListener('blur',stopOnBlur)
  window.addEventListener('pagehide',flushReading)
  try{unlistenPhoneMove=await watchNativePhoneMove(p=>{if(phoneMode.value&&!phoneBusy.value){state.value.settings.phonePosition=normalizePhonePosition(p);scheduleFullSave()}})}catch{/* browser/native without listener support */}
})
onUnmounted(() => {
  if(scrollFrame)cancelAnimationFrame(scrollFrame);unlistenPhoneMove?.();window.removeEventListener('keydown', keyboard);document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('blur',stopOnBlur);stopAutoScroll();finishHistory();window.removeEventListener('pagehide',flushReading);if(saveTimer)persist();else flushReading()
})
</script>

<template>
  <main :class="['app',state.settings.theme,phoneMode?'phone':state.settings.layout,{'phone-preview':phoneMode&&phonePreview,'phone-minimal':phoneMode&&state.settings.phoneMinimal}]" :style="{'--sidebar-width':(sidebarPreview??state.settings.sidebarWidth)+'px','--phone-width':(phoneActual?.width??state.settings.phoneWidth)+'px','--phone-height':(phoneActual?.height??state.settings.phoneHeight)+'px'}">
    <header class="top">
      <strong>ZRead</strong>
      <button @click="showShelf" :class="{selected:screen==='shelf'}" :disabled="!ready||phoneBusy">书架</button>
      <button v-if="screen==='shelf'" :disabled="!ready" @click="openWorkspace('library')">阅读工作台</button>
      <template v-else-if="!phoneMode">
        <button :disabled="phoneBusy" @click="setLayout('workbench')" :class="{selected:state.settings.layout==='workbench'}">工作台</button>
        <button :disabled="phoneBusy" @click="setLayout('compact')" :class="{selected:state.settings.layout==='compact'}">精简</button>
        <button :disabled="phoneBusy" @click="setLayout('line')" :class="{selected:state.settings.layout==='line'}">单行</button>
        <button :disabled="!book||phoneBusy||loadingChapter||paging" @click="enterPhone">手机阅读</button>
      </template>
      <button v-else :disabled="phoneBusy" @click="exitPhone">恢复窗口</button>
      <span class="grow"></span>
      <button v-if="!phoneMode" @click="changeSettings({theme:state.settings.theme==='dark'?'light':'dark'})">主题</button>
      <button :disabled="phoneBusy" @click="openSettings">阅读设置</button>
      <button v-if="!phoneMode" @click="persist" :disabled="!ready">保存</button>
      <button v-if="!phoneMode" :disabled="!ready||editorBusy()||loadingChapter||paging" @click="openBackup">备份</button>
      <button v-if="!phoneMode" @click="stopAutoScroll();showAbout=true">关于</button>
    </header>
    <p v-if="fatal" class="banner error">{{fatal}}</p>
    <p v-else-if="!ready" class="banner">正在读取本地数据…</p>
    <BookShelf v-else-if="screen==='shelf'" :books="state.books" :active-book-id="state.activeBookId"
      :busy="busy" :source-count="state.sources.length" :history="state.history" @history-open="openHistory" @history-clear="clearHistory" @open="openFromShelf" @remove="deleteBook"
      @import="fileInput?.click()" @group="setBookGroup" @sources="openWorkspace('sources')" @search="openWorkspace('search')" />
    <div v-else class="workarea">
      <nav v-if="!phoneMode&&state.settings.layout==='workbench'" class="activity">
        <button @click="tab='library'" :class="{selected:tab==='library'}" title="书籍与章节" aria-label="书籍与章节"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h6v16H3z M10 4h5v16h-5z M16 5l4-1 4 15-4 1z"/></svg></button>
        <button @click="tab='sources'" :class="{selected:tab==='sources'}" title="书源" aria-label="书源"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16 M4 12h16 M4 18h16 M2 6h0 M2 12h0 M2 18h0"/></svg></button>
        <button @click="tab='search'" :class="{selected:tab==='search'}" title="搜索" aria-label="搜索"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 1 0 0 14a7 7 0 0 0 0-14 M15 15l6 6"/></svg></button>
        <button @click="tab='find'" :class="{selected:tab==='find'}" title="书签与正文检索" aria-label="书签与正文检索"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button>
      </nav>
      <aside v-if="!phoneMode&&state.settings.layout==='workbench'" class="sidebar">
        <template v-if="tab==='library'">
          <div class="section-title">书籍与章节 <button :disabled="busy" @click="fileInput?.click()">＋ TXT/EPUB</button></div>
          <div v-if="!state.books.length" class="muted">导入本地 TXT/EPUB 或搜索在线书籍。</div>
          <div v-for="b in state.books" :key="b.id" class="book-row">
            <button class="book-name" :class="{selected:b.id===book?.id}" @click="chooseBook(b)">{{b.title}}<small>{{b.kind==='local'?'本地':'在线'}}</small></button>
            <button @click="deleteBook(b)" title="移除书籍">×</button>
          </div>
          <section v-if="book?.kind==='online'" class="book-tools">
            <div class="section-title">在线书籍管理</div>
            <small>{{currentSource(book.sourceId)?.name||'原书源已移除'}} · 缓存 {{cachedCount}}/{{book.chapters.length}} 章</small>
            <div class="source-tools"><button :disabled="!!maintenance||busy" @click="refreshCurrent">刷新目录</button><button :disabled="!!maintenance||busy" @click="findSwitchSources">查找换源</button></div>
            <div class="source-tools"><select v-model="cacheMode" aria-label="缓存范围" :disabled="!!maintenance"><option value="current">当前章起</option><option value="all">从书首起</option><option value="range">指定范围</option></select><select v-model.number="cacheLimit" aria-label="缓存数量" :disabled="!!maintenance"><option :value="20">20 章</option><option :value="50">50 章</option><option :value="100">100 章</option><option :value="500">500 章</option></select><button :disabled="!!maintenance||busy" @click="downloadCache">开始缓存</button><button :disabled="!!maintenance||loadingChapter||paging" @click="clearCache">清理缓存</button></div>
            <div v-if="cacheMode==='range'" class="source-tools"><label>起 <input v-model.number="cacheFrom" aria-label="缓存起始章节" type="number" min="1" :max="book.chapters.length"></label><label>止 <input v-model.number="cacheTo" aria-label="缓存结束章节" type="number" min="1" :max="book.chapters.length"></label></div>
            <details v-if="cacheIssues.length"><summary>缓存失败 {{cacheFailed}} 章</summary><small v-for="issue in cacheIssues" :key="issue">{{issue}}</small></details>
            <p v-if="maintenance" class="muted">{{maintenance}} <template v-if="maintenance==='查找换源'">{{switchChecked}}/{{switchTotal}}</template><template v-if="maintenance==='缓存章节'">{{cacheDone}}/{{cacheTotal}} 已落盘 · {{cacheFailed}} 失败</template> <button @click="stopMaintenance">取消</button></p>
            <p v-if="maintenanceError" class="error">{{maintenanceError}}</p>
            <div v-if="switchFor===book.id&&switchCandidates.length">
              <small>同名同作者候选；选定后仍需确认章节身份</small>
              <div v-for="r in switchCandidates" :key="r.sourceId+r.url" class="source-tools"><small>{{currentSource(r.sourceId)?.name}}</small><button :disabled="!!maintenance||busy" @click="changeSource(r)">换到此源</button></div>
            </div>
          </section>
          <template v-if="book">
            <div class="chapter-controls">
            <div class="section-title">章节（{{book.chapters.length}}） <button @click="revealCurrentChapter">定位当前</button></div>
            <input v-model="chapterQuery" aria-label="筛选章节" placeholder="筛选章节标题" class="chapter-filter">
            <p v-if="chapterQuery" class="muted">匹配 {{chapterFiltered.length}} 章</p>
            <div v-if="chapterPages>1" class="source-tools"><button :disabled="chapterPage<=1" @click="chapterPage--">上一页</button><small>{{chapterPage}} / {{chapterPages}}</small><button :disabled="chapterPage>=chapterPages" @click="chapterPage++">下一页</button></div>
            </div>
            <button v-for="c in chapterRows" :key="c.id" class="chapter-row" :class="{selected:c.id===chapter?.id}" :title="c.title" @click="chooseBook(book!,c.id,false)">{{c.title}} <small v-if="hasBody(c)">✓</small></button>
          </template>
        </template>
        <template v-if="tab==='sources'">
          <div class="section-title">书源 {{enabledCount}}/{{state.sources.length}} <div class="source-tools"><button :disabled="editorBusy()" @click="openSourceEditor()">新建</button><button :disabled="editorBusy()" @click="sourceInput?.click()">＋ JSON</button></div></div>
          <p class="muted">支持 CSS、XPath、JSONPath、GET/POST 与 UTF-8/GBK；纯 JS 仅在单源显式允许后进入隔离沙箱。静态通过不代表实际站点可用。</p>
          <input v-model="sourceFilter" aria-label="筛选书源" placeholder="筛选书源名称／分组" style="width:100%">
          <div class="source-tools">
            <select v-model="sourceGroup" aria-label="书源分组"><option value="">全部分组</option><option v-for="g in groups" :key="g.id" :value="g.id">{{g.label}} ({{g.count}})</option></select>
            <select v-model="sourceState" aria-label="书源状态"><option value="all">全部状态</option><option value="enabled">已启用</option><option value="disabled">已停用</option><option value="unsupported">不兼容</option><option value="healthy">搜索有结果</option><option value="failed">搜索失败</option><option value="empty">搜索无结果</option><option value="untested">未检测</option></select>
            <button :disabled="!compatibleFiltered.length||!!maintenance" @click="bulkEnable(true)">启用筛选 ({{compatibleFiltered.length}})</button>
            <button :disabled="!compatibleFiltered.length||!!maintenance" @click="bulkEnable(false)">停用筛选 ({{compatibleFiltered.length}})</button>
          </div>
          <div class="source-tools"><label>重复源 <select v-model="duplicatePolicy" aria-label="重复源导入策略"><option value="skip">跳过</option><option value="replace">更新</option></select></label><small>仅更改本地列表</small></div>
          <input v-model="testKeyword" aria-label="单源测试关键词" placeholder="单源／批量检测关键词" style="width:100%">
          <div class="source-tools"><button :disabled="editorBusy()||!compatibleFiltered.length" @click="batchHealth">检测筛选前 {{Math.min(30,compatibleFiltered.length)}} 个</button><button v-if="maintenance==='书源健康检测'" @click="stopMaintenance">停止检测</button><small v-if="healthTotal">{{healthDone}}/{{healthTotal}} · 有结果 {{healthPassed}} · 空 {{healthEmpty}} · 失败 {{healthFailed}}</small></div>
          <div v-if="sourceTotalPages>1" class="section-title"><button :disabled="sourcePage<=1" @click="sourcePage--">上一页</button><small>{{sourcePage}} / {{sourceTotalPages}}</small><button :disabled="sourcePage>=sourceTotalPages" @click="sourcePage++">下一页</button></div>
          <article v-for="s in visibleSources" :key="s.id" class="source-row">
            <div><label><input type="checkbox" v-model="s.enabled" @change="persist" :disabled="!!s.problems.length||!!maintenance"> {{s.name}}</label><span><button :disabled="editorBusy()" @click="openSourceEditor(s)">编辑</button><button :disabled="editorBusy()" @click="deleteSource(s)">×</button></span></div>
            <small>{{s.group || '未分组'}} · {{s.origin}}</small>
            <div v-if="sourceHasPureScript(s.raw)" class="source-tools"><small>{{s.scriptAllowed?'已允许纯 JS 沙箱':'JS 默认禁用'}}</small><button :disabled="editorBusy()" @click="togglePureScript(s)">{{s.scriptAllowed?'撤回 JS':'允许纯 JS'}}</button></div>
            <div class="source-tools">
              <small v-if="s.health">最近搜索：{{s.health.outcome==='result'?'返回 '+s.health.count+' 条':s.health.outcome==='empty'?'无结果':'失败'}} · {{s.health.durationMs}}ms</small>
              <small v-else>{{s.problems.length?'静态不兼容':'静态通过／未实际搜索'}}</small>
              <button :disabled="!!s.problems.length||editorBusy()" @click="testSource(s)">{{testingSourceId===s.id?'测试中…':'单源测试'}}</button>
            </div>
            <small v-if="s.health?.message" class="error">{{healthLabel[s.health.category||'other']}} · {{s.health.message}}</small>
            <details v-if="diagnosticSourceId===s.id&&diagnosticResults.length"><summary>选择合法样本检测详情/目录/正文</summary>
              <div v-for="r in diagnosticResults" :key="r.url" class="source-tools"><small>{{r.title}} · {{r.author}}</small><button :disabled="editorBusy()" @click="testFullChain(s,r)">检测链路</button></div>
            </details>
            <details v-if="s.diagnostic"><summary>最近完整链路 · {{s.diagnostic.title}}</summary>
              <small v-for="stage in s.diagnostic.stages" :key="stage.stage" :class="{error:stage.outcome==='error'}">{{stage.stage==='detail'?'详情':stage.stage==='toc'?'目录':'正文'}}：{{stage.outcome==='ok'?'通过':'失败'}} · {{stage.summary}}</small>
            </details>
            <details v-if="s.problems.length"><summary>规则不兼容（{{s.problems.length}}）</summary><ul><li v-for="p in s.problems" :key="p">{{p}}</li></ul></details>
          </article>
        </template>
        <template v-if="tab==='search'">
          <div class="section-title">搜索在线书籍</div>
          <div class="source-tools">
            <select v-model="searchGroup" aria-label="搜索范围" :disabled="searching"><option value="">全部分组</option><option v-for="g in groups" :key="g.id" :value="g.id">{{g.label}}</option></select>
            <select v-model.number="searchLimit" aria-label="搜索源数量" :disabled="searching"><option :value="40">前 40 个</option><option :value="100">前 100 个</option><option :value="0">全部启用</option></select>
          </div>
          <div class="source-tools"><label>每源搜索页数 <select v-model.number="pagesPerSource" aria-label="每源搜索页数" :disabled="searching"><option :value="1">1 页</option><option :value="2">2 页</option><option :value="3">3 页</option></select></label></div>
          <p class="muted">{{availableSearchChildren}} 个启用候选 · 本次最多 {{searchLimit?Math.min(searchLimit,availableSearchChildren):availableSearchChildren}} 个</p>
          <form @submit.prevent="search" class="search"><input v-model="query" placeholder="书名／作者"><button :disabled="editorBusy()">搜索</button></form>
          <button v-if="searching" @click="cancelSearch">取消</button>
          <p class="muted">{{searchDone}}/{{searchTotal}} 已搜索 · {{groupedResults.length}} 组书籍 · {{errors.length}} 个源异常 <template v-if="searchCapped">· 已达结果上限</template></p>
          <div v-if="searchTotalPages>1" class="section-title"><button :disabled="searchPage<=1" @click="searchPage--">上一页</button>{{searchPage}} / {{searchTotalPages}}<button :disabled="searchPage>=searchTotalPages" @click="searchPage++">下一页</button></div>
          <article v-for="group in resultPage" :key="group.id" class="search-row">
            <strong>{{group.title}}</strong><small>{{group.author || '作者未知'}} · {{group.results.length}} 个候选来源</small>
            <div v-if="group.results.length===1"><small>{{currentSource(group.results[0]?.sourceId)?.name}}</small><button :disabled="busy" @click="addOnline(group.results[0]!)">加入书架</button></div>
            <details v-else><summary>选择书源（不自动混合正文）</summary><div v-for="result in group.results" :key="result.sourceId+result.url" class="source-tools"><small>{{currentSource(result.sourceId)?.name}}</small><button :disabled="busy" @click="addOnline(result)">加入书架</button></div></details>
          </article>
          <details v-if="errors.length"><summary>失败详情</summary><p v-for="(e,i) in errors.slice(0,100)" :key="i">{{e}}</p><small v-if="errors.length>100">其余 {{errors.length-100}} 个失败源详见书源管理。</small></details>
        </template>
        <template v-if="tab==='find'">
          <p v-if="!book" class="muted">先打开一本书。</p>
          <template v-else>
            <div class="section-title">书签（{{book.bookmarks?.length||0}}）</div>
            <form class="search" @submit.prevent="addBookmark"><input v-model="bookmarkLabel" placeholder="书签名称（可选）" maxlength="80"><button :disabled="loadingChapter">添加</button></form>
            <div v-for="mark in book.bookmarks" :key="mark.id" class="source-tools"><button @click="openBookmark(mark)">{{mark.label}}</button><button aria-label="删除书签" @click="removeBookmark(mark)">×</button></div>
            <div class="section-title">正文检索</div>
            <small>本地书搜索全部正文，在线书仅搜索已缓存章节，精确文字匹配。最多显示 200 处。</small>
            <form class="search" @submit.prevent="findText"><input ref="findInput" v-model="textQuery" aria-label="正文关键词" placeholder="查找正文" maxlength="100"><button :disabled="textSearching">查找</button></form>
            <button v-if="textSearching" @click="cancelText">取消检索</button>
            <p class="muted">{{textFindStatus}}</p>
            <div v-for="match in textMatches" :key="match.chapterId+':'+match.offset" class="search-row">
              <small>{{match.chapterTitle}}</small><button class="match-snippet" @click="openTextMatch(match)">{{match.snippet}}</button>
            </div>
          </template>
        </template>
      </aside>
      <div v-if="!phoneMode&&state.settings.layout==='workbench'" class="sidebar-resize" role="separator" aria-label="调整侧栏宽度" aria-orientation="vertical" :aria-valuenow="sidebarPreview??state.settings.sidebarWidth" aria-valuemin="220" aria-valuemax="520" tabindex="0" @pointerdown="startSidebarResize" @pointermove="moveSidebarResize" @pointerup="finishSidebarResize" @pointercancel="finishSidebarResize" @keydown="keyboardSidebar"></div>
      <section class="editor">
        <div class="editor-toolbar">
          <button @click="move(-1)" :disabled="chapterIndex<=0" title="上一章" aria-label="上一章">{{phoneMode&&state.settings.phoneMinimal?'‹':'‹ 上一章'}}</button>
          <span class="title">{{book?.title || '未打开书籍'}}<template v-if="chapter"> / {{chapter.title}}</template></span>
          <button @click="move(1)" :disabled="!book || chapterIndex>=book.chapters.length-1" title="下一章" aria-label="下一章">{{phoneMode&&state.settings.phoneMinimal?'›':'下一章 ›'}}</button>
          <button :disabled="!book||loadingChapter" @click="toggleAutoScroll">{{autoScrolling?'暂停滚屏':'自动滚屏'}}</button>
          <button v-if="phoneMode||state.settings.layout==='workbench'" :disabled="!book||loadingChapter" title="添加当前书签" @click="tab='find';addBookmark()">☆</button>
          <label v-if="!phoneMode&&state.settings.layout==='workbench'"><input type="checkbox" :checked="state.settings.continuous" @change="toggleContinuous"> 连续阅读</label>
          <label v-if="!phoneMode&&state.settings.layout==='workbench'">字号 <input type="number" min="12" max="36" :value="state.settings.fontSize" @change="changeSettings({fontSize:Number(($event.target as HTMLInputElement).value)})"></label>
        </div>
        <div ref="reader" class="reader" :style="readerStyle" tabindex="0" @scroll="onScroll" @wheel.passive="onReaderWheel">
          <div v-if="loadingChapter" class="empty">载入章节…</div>
          <div v-else-if="chapterError" class="empty error">{{chapterError}} <button v-if="book" @click="chooseBook(book)">重试</button></div>
          <template v-else-if="visibleChapters.length && book">
            <section v-for="{index,c} in visibleChapters" :key="book.id+':'+c.id" class="reader-chapter" :data-chapter-index="index">
              <div v-if="state.settings.continuous" class="reader-chapter-title">{{c.title}}</div>
              <ReaderBody :text="c.text" :spacing="state.settings.paragraphSpacing"/>
            </section>
            <p v-if="paging" class="muted chapter-tail">正在预加载章节…</p>
            <p v-if="pagingError" class="error chapter-tail">{{pagingError}} <button @click="loadAdjacent(pagingDirection,true)">重试</button></p>
          </template>
          <div v-else class="empty">导入一本书，开始阅读。<button @click="fileInput?.click()">导入 TXT/EPUB</button><button @click="setLayout('workbench');tab='sources';sourceInput?.click()">导入书源</button></div>
        </div>
      </section>
    </div>
    <footer class="status"><span v-if="savingError" class="error">{{savingError}}</span><span v-else>{{status || 'Alt+← / → 切章 · Ctrl+B 切换精简 · Ctrl+F 检索 · Esc 恢复'}}</span><span class="grow"></span><span v-if="book && screen==='reader'">{{progress}}% · {{chapterIndex+1}}/{{book.chapters.length}}</span></footer>
    <div v-if="showBackup" class="about-overlay" @click.self="!backupBusy&&(showBackup=false)">
      <section class="about-panel" role="dialog" aria-label="本地备份恢复">
        <div class="section-title">本地备份与恢复 <button :disabled="backupBusy" @click="showBackup=false">关闭 ×</button></div>
        <p>备份包含书架、正文/在线已缓存内容、书源、书签、历史与设置。文件仅保存在本地，可能含个人阅读和源配置信息，请妥善保管。</p>
        <div class="source-tools"><button :disabled="backupBusy" @click="exportFullBackup">导出完整备份</button><button :disabled="backupBusy" @click="exportSources">导出书源 JSON</button><button :disabled="backupBusy" @click="backupInput?.click()">选择备份文件</button></div>
        <p>{{backupStatus}}</p>
        <div v-if="backupPreview">
          <p>备份包含 {{backupPreview.books.length}} 本书、{{backupPreview.sources.length}} 个书源、{{backupPreview.history.length}} 条历史。恢复会替换当前数据并撤销 JS 授权。</p>
          <button :disabled="backupBusy" @click="restoreBackup">确认恢复</button>
        </div>
      </section>
    </div>
    <div v-if="editingSource"  class="about-overlay" @click.self="editingSource=false">
      <section class="about-panel source-editor" role="dialog" aria-label="书源编辑器">
        <div class="section-title">书源编辑器 <button @click="editingSource=false">关闭 ×</button></div>
        <p class="muted">修改本地 Legado JSON（含名称、分组及规则）。检查不发送网络请求；不支持的规则保存后禁用。</p>
        <textarea v-model="editorJson" aria-label="书源 JSON" spellcheck="false"></textarea>
        <p>{{editorMessage}}</p><ul v-if="editorProblems.length"><li v-for="problem in editorProblems" :key="problem">{{problem}}</li></ul>
        <div class="source-tools"><button @click="checkEdited()">静态检查</button><button @click="checkEdited(true)">保存书源</button></div>
      </section>
    </div>
    <div v-if="showSettings"  class="about-overlay" @click.self="showSettings=false">
      <section class="about-panel settings-panel" role="dialog" aria-label="阅读设置">
        <div class="section-title">阅读设置 <button @click="showSettings=false">关闭 ×</button></div>
        <label>主题 <select :value="state.settings.theme" @change="changeSettings({theme:($event.target as HTMLSelectElement).value as ReaderSettings['theme']})"><option value="dark">深色</option><option value="light">浅色</option><option value="warm">暖色</option></select></label>
        <label>字体 <select :value="state.settings.font" @change="changeSettings({font:($event.target as HTMLSelectElement).value as ReaderSettings['font']})"><option value="mono">等宽／工作台</option><option value="sans">无衬线</option><option value="serif">衬线</option></select></label>
        <label>系统字体 <select aria-label="系统字体" :value="state.settings.systemFont" @change="changeSettings({systemFont:($event.target as HTMLSelectElement).value})"><option value="">使用字体类别</option><option v-if="state.settings.systemFont&&!fontList.includes(state.settings.systemFont)" :value="state.settings.systemFont">{{state.settings.systemFont}}</option><option v-for="name in fontList" :key="name" :value="name">{{name}}</option></select></label>
        <label>手动字体名称 <input aria-label="手动字体名称" type="text" maxlength="128" :value="state.settings.systemFont" @change="changeSettings({systemFont:($event.target as HTMLInputElement).value})"></label>
        <small v-if="fontsBusy">正在读取系统字体…</small><small v-else-if="fontsMessage">{{fontsMessage}}</small>
        <label>字号 <input aria-label="设置字号" type="number" min="12" max="36" :value="state.settings.fontSize" @change="changeSettings({fontSize:Number(($event.target as HTMLInputElement).value)})"></label>
        <label>行距 <input aria-label="设置行距" type="number" min="1.2" max="2.8" step=".1" :value="state.settings.lineHeight" @change="changeSettings({lineHeight:Number(($event.target as HTMLInputElement).value)})"></label>
        <label>段距 (px) <input aria-label="设置段距" type="number" min="0" max="24" :value="state.settings.paragraphSpacing" @change="changeSettings({paragraphSpacing:Number(($event.target as HTMLInputElement).value)})"></label>
        <label>页边距 (px) <input aria-label="设置页边距" type="number" min="4" max="64" :value="state.settings.pageMargin" @change="changeSettings({pageMargin:Number(($event.target as HTMLInputElement).value)})"></label>
        <label><input type="checkbox" :checked="state.settings.customColors" @change="changeSettings({customColors:($event.target as HTMLInputElement).checked})"> 自定义正文配色</label>
        <label v-if="state.settings.customColors">正文颜色 <input aria-label="正文颜色" type="color" :value="state.settings.readerForeground" @change="changeSettings({readerForeground:($event.target as HTMLInputElement).value})"></label>
        <label v-if="state.settings.customColors">背景颜色 <input aria-label="背景颜色" type="color" :value="state.settings.readerBackground" @change="changeSettings({readerBackground:($event.target as HTMLInputElement).value})"></label>
        <label v-if="!phoneMode">侧栏宽度 <input aria-label="设置侧栏宽度" type="number" min="220" max="520" step="20" :value="state.settings.sidebarWidth" @change="changeSettings({sidebarWidth:Number(($event.target as HTMLInputElement).value)})"></label>
        <label v-if="!phoneMode">正文宽度 <input aria-label="设置正文宽度" type="number" min="480" max="1400" step="40" :value="state.settings.readerWidth" @change="changeSettings({readerWidth:Number(($event.target as HTMLInputElement).value)})"></label>
        <div class="section-title">手机阅读窗口（逻辑像素）</div>
        <div class="source-tools phone-presets"><button v-for="size in PHONE_PRESETS" :key="size.width" :disabled="phoneBusy" @click="changeSettings({phoneWidth:size.width,phoneHeight:size.height})">{{size.width}} × {{size.height}}</button></div>
        <label><input type="checkbox" :checked="state.settings.phoneMinimal" @change="changeSettings({phoneMinimal:($event.target as HTMLInputElement).checked})"> 手机模式精简工具栏</label>
        <button @click="changeSettings({phonePosition:undefined})">清除记忆的手机窗口位置</button>
        <label>窗口宽度 <input aria-label="手机窗口宽度" type="number" min="320" max="560" step="10" :disabled="phoneBusy" :value="state.settings.phoneWidth" @change="changeSettings({phoneWidth:Number(($event.target as HTMLInputElement).value)})"></label>
        <label>窗口高度 <input aria-label="手机窗口高度" type="number" min="480" max="960" step="20" :disabled="phoneBusy" :value="state.settings.phoneHeight" @change="changeSettings({phoneHeight:Number(($event.target as HTMLInputElement).value)})"></label>
        <label>自动滚屏速度(px/s) <input aria-label="滚屏速度" type="number" min="10" max="180" step="5" :value="state.settings.autoScrollSpeed" @change="changeSettings({autoScrollSpeed:Number(($event.target as HTMLInputElement).value)})"></label>
        <label><input type="checkbox" :checked="state.settings.shortcuts" @change="changeSettings({shortcuts:($event.target as HTMLInputElement).checked})"> 启用应用内阅读快捷键</label>
        <p class="muted">Alt+←/→ 切章；PageUp/PageDown 滚动；Ctrl+F 检索；Ctrl+B 切换精简阅读；Esc 恢复精简或手机窗口。仅应用内生效。</p>
        <button @click="changeSettings({fontSize:17,lineHeight:1.8,readerWidth:840,font:'mono',systemFont:'',phoneMinimal:true,phonePosition:undefined,paragraphSpacing:0,pageMargin:24,customColors:false,readerForeground:'#d4d4d4',readerBackground:'#1e1e1e',theme:'dark',shortcuts:true,autoScrollSpeed:45,sidebarWidth:280,phoneWidth:390,phoneHeight:720})">恢复默认排版</button>
      </section>
    </div>
    <div v-if="showAbout" class="about-overlay" @click.self="!updateBusy&&(showAbout=false)">
      <section class="about-panel" role="dialog" aria-label="关于 ZRead"><div class="section-title">ZRead 0.3.9 · GPL-3.0 <button :disabled="updateBusy" @click="showAbout=false">关闭 ×</button></div>
        <p>对应源代码：github.com/zeng865170091/ZRead（构建记录标注提交版本）。</p>
        <div class="section-title">免安装在线更新</div>
        <div class="source-tools"><button :disabled="updateBusy" @click="inspectUpdate">检查更新</button><button v-if="updateInfo?.status==='available'" :disabled="updateBusy||editorBusy()" @click="installUpdate">下载并更新 {{updateInfo.version}}</button></div>
        <p v-if="updateInfo?.keyFingerprint" class="muted">更新公钥 SHA256：{{updateInfo.keyFingerprint}}</p>
        <p class="muted">{{updateMessage}} <template v-if="updateInfo?.status==='available'">· {{Math.round((updateInfo.size||0)/1024/1024*10)/10}} MiB</template></p>
        <details><summary>上游来源及第三方声明</summary><pre>{{thirdParty}}</pre></details>
        <details><summary>GPL-3.0 许可证</summary><pre>{{gplLicense}}</pre></details>
        <details v-for="(content,path) in licenseTexts" :key="path"><summary>{{path.split('/').pop()}}</summary><pre>{{content}}</pre></details>
      </section>
    </div>
    <input ref="fileInput" aria-label="本地书籍文件" type="file" accept=".txt,.epub,text/plain,application/epub+zip" multiple hidden @change="addTxt">
    <input ref="backupInput" aria-label="备份文件" type="file" accept=".json,application/json" hidden @change="previewBackup">
    <input ref="sourceInput" aria-label="书源文件" type="file" accept=".json,application/json" multiple hidden @change="addSources">
  </main>
</template>
