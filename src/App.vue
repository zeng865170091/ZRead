<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { initialState, bookProgress, type Book, type SearchResult, type Source, type Layout } from './models'
import BookShelf from './BookShelf.vue'
import { importTxt } from './local'
import { importSources, searchSource, openOnlineBook, loadChapter } from './sources'
import { loadState, saveState, fetchHtml } from './storage'

const state = ref(initialState())
const ready = ref(false), fatal = ref(''), status = ref(''), savingError = ref('')
type Tab = 'library'|'sources'|'search'
const tab = ref<Tab>('library')
const screen = ref<'shelf'|'reader'>('shelf')
const fileInput = ref<HTMLInputElement>(), sourceInput = ref<HTMLInputElement>(), reader = ref<HTMLElement>()
const query = ref(''), results = ref<SearchResult[]>([]), searching = ref(false), errors = ref<string[]>([])
const busy = ref(false), loadingChapter = ref(false), chapterError = ref('')
let selectionGeneration = 0, searchGeneration = 0, scrollTimer: ReturnType<typeof setTimeout> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined, writeQueue = Promise.resolve(), restoring = false
const book = computed(() => state.value.books.find(b => b.id === state.value.activeBookId))
const chapterIndex = computed(() => book.value?.chapters.findIndex(c => c.id === book.value?.position.chapterId) ?? -1)
const chapter = computed(() => book.value?.chapters[chapterIndex.value])
const progress = computed(() => book.value ? bookProgress(book.value) : 0)
const enabledCount = computed(() => state.value.sources.filter(s => s.enabled && !s.problems.length).length)
function persist() {
  if (!ready.value) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = undefined
  // Serialize snapshots; an older asynchronous write must never replace a newer snapshot.
  const snapshot = JSON.parse(JSON.stringify(state.value))
  writeQueue = writeQueue.catch(() => {}).then(() => saveState(snapshot)).then(() => { savingError.value = '' }, e => { savingError.value = '保存失败：' + String(e) })
}
function scheduleSave() {
  if (!ready.value) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 300)
}
watch(state, scheduleSave, { deep: true })
function message(e: unknown) { status.value = e instanceof Error ? e.message : String(e) }
function currentSource(id?: string) { return state.value.sources.find(s => s.id === id) }
async function restoreScroll(ratio: number) {
  restoring = true
  await nextTick()
  if (reader.value) reader.value.scrollTop = Math.max(0, reader.value.scrollHeight - reader.value.clientHeight) * ratio
  await nextTick()
  restoring = false
}
async function chooseBook(b: Book, id?: string, keep = true) {
  const generation = ++selectionGeneration
  screen.value = 'reader'
  state.value.activeBookId = b.id
  b.lastReadAt = Date.now()
  const c = b.chapters.find(ch => ch.id === (id || b.position.chapterId)) ?? b.chapters[0]
  if (!c) return
  if (!keep || b.position.chapterId !== c.id) b.position = { chapterId: c.id, ratio: 0 }
  chapterError.value = ''
  if (state.value.settings.layout !== 'workbench') tab.value = 'library'
  loadingChapter.value = c.text === undefined
  try {
    if (c.text === undefined) {
      const source = currentSource(b.sourceId)
      if (!source) throw new Error('书源不存在，已缓存章节仍可阅读')
      c.text = await loadChapter(source, c, fetchHtml)
      if (!c.text) throw new Error('未获取到正文')
    }
    if (generation === selectionGeneration) await restoreScroll(b.position.ratio)
  } catch (e) {
    if (generation === selectionGeneration) chapterError.value = String(e instanceof Error ? e.message : e)
  } finally {
    if (generation === selectionGeneration) loadingChapter.value = false
    persist()
  }
}
function showShelf() {
  selectionGeneration++
  screen.value = 'shelf'; loadingChapter.value = false; chapterError.value = ''
  persist()
}
async function openWorkspace(nextTab: Tab) {
  const b = book.value
  state.value.settings.layout = 'workbench'
  screen.value = 'reader'; tab.value = nextTab
  if (b) await chooseBook(b)
}
function openFromShelf(b: Book) {
  tab.value = 'library'
  void chooseBook(b)
}
function move(delta: number) {
  const b = book.value, next = b?.chapters[chapterIndex.value + delta]
  if (b && next) void chooseBook(b, next.id, false)
}
function onScroll() {
  if (restoring || loadingChapter.value || !reader.value || !book.value || !chapter.value?.text) return
  const target = reader.value
  const span = target.scrollHeight - target.clientHeight
  book.value.position.ratio = span > 0 ? Math.min(1, Math.max(0, target.scrollTop / span)) : 0
  if (scrollTimer) clearTimeout(scrollTimer)
  scrollTimer = setTimeout(persist, 250)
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
        const b = await importTxt(file)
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
  if (!files.length) return
  busy.value = true
  try {
    const map = new Map(state.value.sources.map(s => [s.id, s])); let imported = 0, rejected = 0, duplicate = 0
    const failures: string[] = []
    for (const file of files) {
      try {
        if (file.size > 5 * 1024 * 1024) throw new Error('单个书源文件不得超过 5 MiB')
        const parsed = importSources(await file.text()); rejected += parsed.rejected
        for (const s of parsed.sources) { if (map.has(s.id)) { duplicate++; continue } map.set(s.id, s); imported++ }
      } catch (e) { failures.push(file.name + ': ' + String(e instanceof Error ? e.message : e)) }
    }
    state.value.sources = [...map.values()]; tab.value = 'sources'
    if (screen.value === 'shelf') await openWorkspace('sources')
    status.value = '新增 ' + imported + ' 个，跳过重复 ' + duplicate + ' 个，无效 ' + rejected + ' 个。复杂规则保留但默认禁用。' + failures.join('；')
  } finally { busy.value = false; persist() }
}
async function search() {
  const word = query.value.trim(); if (!word) return
  const active = state.value.sources.filter(s => s.enabled && !s.problems.length)
  if (!active.length) { status.value = '请先导入并启用兼容书源'; return }
  const generation = ++searchGeneration
  results.value = []; errors.value = []; searching.value = true; tab.value = 'search'
  let index = 0
  async function worker() {
    while (generation === searchGeneration && index < active.length) {
      const src = active[index++]!
      try { const found = await searchSource(src, word, fetchHtml); if (generation === searchGeneration) results.value.push(...found) }
      catch (e) { if (generation === searchGeneration) errors.value.push(src.name + ': ' + String(e instanceof Error ? e.message : e)) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, active.length) }, worker))
  if (generation === searchGeneration) { searching.value = false; status.value = '搜索完成，共 ' + results.value.length + ' 条结果' }
}
function cancelSearch() { searchGeneration++; searching.value = false; status.value = '已停止剩余搜索任务' }
async function addOnline(result: SearchResult) {
  const src = currentSource(result.sourceId); if (!src) return
  const existing = state.value.books.find(b => b.kind === 'online' && b.sourceId === src.id && b.url === result.url)
  if (existing) { tab.value = 'library'; await chooseBook(existing); return }
  busy.value = true
  try {
    const loaded = await openOnlineBook(src, result, fetchHtml)
    state.value.books.push(loaded); tab.value = 'library'; await chooseBook(state.value.books[state.value.books.length - 1]!)
    status.value = '已加入书架'
  } catch (e) { message(e) } finally { busy.value = false; persist() }
}
function deleteBook(b: Book) {
  if (!window.confirm('从 ZRead 书架移除《' + b.title + '》及本地缓存？原始 TXT 文件不受影响。')) return
  const wasActive = state.value.activeBookId === b.id
  state.value.books = state.value.books.filter(x => x.id !== b.id)
  if (wasActive) {
    selectionGeneration++; state.value.activeBookId = ''; loadingChapter.value = false; chapterError.value = ''
    if (screen.value === 'reader' && state.value.books[0]) void chooseBook(state.value.books[0])
  }
  persist()
}
function deleteSource(src: Source) {
  if (!window.confirm('移除书源？由它添加的书籍及已缓存章节会保留。')) return
  state.value.sources = state.value.sources.filter(s => s.id !== src.id); persist()
}
async function setLayout(layout: Layout) {
  const ratio = book.value?.position.ratio ?? 0
  state.value.settings.layout = layout; await restoreScroll(ratio); persist()
}
function keyboard(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  if (t?.matches('input,textarea,select,button,[contenteditable="true"]') || screen.value !== 'reader') return
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); move(-1) }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); move(1) }
  if (e.key === 'Escape' && state.value.settings.layout !== 'workbench') void setLayout('workbench')
}
onMounted(async () => {
  try { state.value = await loadState(); ready.value = true
  } catch (e) { fatal.value = '读取本地数据失败，已暂停写入以保护原数据：' + String(e) }
  window.addEventListener('keydown', keyboard)
})
onUnmounted(() => {
  window.removeEventListener('keydown', keyboard); if (scrollTimer) clearTimeout(scrollTimer); persist()
})
</script>

<template>
  <main :class="['app', state.settings.theme, state.settings.layout]">
    <header class="top">
      <strong>ZRead</strong>
      <button @click="showShelf" :class="{selected:screen==='shelf'}" :disabled="!ready">书架</button>
      <button v-if="screen==='shelf'" :disabled="!ready" @click="openWorkspace('library')">阅读工作台</button>
      <template v-else>
        <button @click="setLayout('workbench')" :class="{selected:state.settings.layout==='workbench'}">工作台</button>
        <button @click="setLayout('compact')" :class="{selected:state.settings.layout==='compact'}">精简</button>
        <button @click="setLayout('line')" :class="{selected:state.settings.layout==='line'}">单行</button>
      </template>
      <span class="grow"></span>
      <button @click="state.settings.theme=state.settings.theme==='dark'?'light':'dark'">主题</button>
      <button @click="persist" :disabled="!ready">保存</button>
    </header>
    <p v-if="fatal" class="banner error">{{fatal}}</p>
    <p v-else-if="!ready" class="banner">正在读取本地数据…</p>
    <BookShelf v-else-if="screen==='shelf'" :books="state.books" :active-book-id="state.activeBookId"
      :busy="busy" :source-count="state.sources.length" @open="openFromShelf" @remove="deleteBook"
      @import="fileInput?.click()" @sources="openWorkspace('sources')" @search="openWorkspace('search')" />
    <div v-else class="workarea">
      <nav v-if="state.settings.layout==='workbench'" class="activity">
        <button @click="tab='library'" :class="{selected:tab==='library'}" title="书籍与章节">📚</button>
        <button @click="tab='sources'" :class="{selected:tab==='sources'}" title="书源">⌘</button>
        <button @click="tab='search'" :class="{selected:tab==='search'}" title="搜索">⌕</button>
      </nav>
      <aside v-if="state.settings.layout==='workbench'" class="sidebar">
        <template v-if="tab==='library'">
          <div class="section-title">书籍与章节 <button :disabled="busy" @click="fileInput?.click()">＋ TXT</button></div>
          <div v-if="!state.books.length" class="muted">导入本地 TXT 或搜索在线书籍。</div>
          <div v-for="b in state.books" :key="b.id" class="book-row">
            <button class="book-name" :class="{selected:b.id===book?.id}" @click="chooseBook(b)">{{b.title}}<small>{{b.kind==='local'?'本地':'在线'}}</small></button>
            <button @click="deleteBook(b)" title="移除书籍">×</button>
          </div>
          <div v-if="book" class="section-title">章节（{{book.chapters.length}}）</div>
          <button v-for="c in book?.chapters" :key="c.id" class="chapter-row" :class="{selected:c.id===chapter?.id}" @click="chooseBook(book!,c.id,false)">{{c.title}} <small v-if="c.text!==undefined">✓</small></button>
        </template>
        <template v-if="tab==='sources'">
          <div class="section-title">书源 {{enabledCount}}/{{state.sources.length}} <button :disabled="busy" @click="sourceInput?.click()">＋ JSON</button></div>
          <p class="muted">仅执行基础 CSS / GET 规则，复杂脚本保留但不执行。</p>
          <article v-for="s in state.sources" :key="s.id" class="source-row">
            <div><label><input type="checkbox" v-model="s.enabled" :disabled="!!s.problems.length"> {{s.name}}</label><button @click="deleteSource(s)">×</button></div>
            <small>{{s.group}} · {{s.origin}}</small>
            <details v-if="s.problems.length"><summary>规则不兼容（{{s.problems.length}}）</summary><ul><li v-for="p in s.problems" :key="p">{{p}}</li></ul></details>
          </article>
        </template>
        <template v-if="tab==='search'">
          <div class="section-title">搜索在线书籍</div>
          <form @submit.prevent="search" class="search"><input v-model="query" placeholder="书名／作者"><button :disabled="searching">搜索</button></form>
          <button v-if="searching" @click="cancelSearch">取消</button>
          <p class="muted">{{results.length}} 条 · {{errors.length}} 个源异常</p>
          <article v-for="(result,i) in results" :key="result.sourceId+result.url+i" class="search-row"><strong>{{result.title}}</strong><small>{{result.author}} · {{currentSource(result.sourceId)?.name}}</small><button :disabled="busy" @click="addOnline(result)">加入书架</button></article>
          <details v-if="errors.length"><summary>失败详情</summary><p v-for="(e,i) in errors" :key="i">{{e}}</p></details>
        </template>
      </aside>
      <section class="editor">
        <div class="editor-toolbar">
          <button @click="move(-1)" :disabled="chapterIndex<=0">‹ 上一章</button>
          <span class="title">{{book?.title || '未打开书籍'}}<template v-if="chapter"> / {{chapter.title}}</template></span>
          <button @click="move(1)" :disabled="!book || chapterIndex>=book.chapters.length-1">下一章 ›</button>
          <label v-if="state.settings.layout==='workbench'">字号 <input type="number" min="12" max="36" v-model.number="state.settings.fontSize"></label>
        </div>
        <div ref="reader" class="reader" @scroll="onScroll">
          <div v-if="loadingChapter" class="empty">载入章节…</div>
          <div v-else-if="chapterError" class="empty error">{{chapterError}} <button v-if="book" @click="chooseBook(book)">重试</button></div>
          <article v-else-if="chapter?.text" class="text" :style="{fontSize:Math.max(12,Math.min(36,Number(state.settings.fontSize)||17))+'px',lineHeight:state.settings.lineHeight}">{{chapter.text}}</article>
          <div v-else class="empty">导入一本书，开始阅读。<button @click="fileInput?.click()">导入 TXT</button><button @click="setLayout('workbench');tab='sources';sourceInput?.click()">导入书源</button></div>
        </div>
      </section>
    </div>
    <footer class="status"><span v-if="savingError" class="error">{{savingError}}</span><span v-else>{{status || 'Alt+← / → 切换章节 · Esc 恢复工作台'}}</span><span class="grow"></span><span v-if="book && screen==='reader'">{{progress}}% · {{chapterIndex+1}}/{{book.chapters.length}}</span></footer>
    <input ref="fileInput" type="file" accept=".txt,text/plain" multiple hidden @change="addTxt">
    <input ref="sourceInput" type="file" accept=".json,application/json" multiple hidden @change="addSources">
  </main>
</template>
