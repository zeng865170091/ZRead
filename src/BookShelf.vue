<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { bookProgress, recentBooks, chapterIndexOf, type Book,type ReadingHistoryEntry } from './models'
const props = defineProps<{ books: Book[]; activeBookId: string; busy: boolean; sourceCount: number;history:ReadingHistoryEntry[] }>()
import {canOpenHistory} from './readingExperience'
import {SHELF_PAGE_SIZE,pageCount,pageItems} from './workbench'
import {filteredBooks,shelfGroups,type ShelfSort} from './libraryTools'
const emit = defineEmits<{ open: [book: Book]; remove: [book: Book]; import: []; sources: []; search: []; group: [book:Book,value:string]; historyOpen:[entry:ReadingHistoryEntry];historyClear:[] }>()
const filter = ref(''),showHistory=ref(false)
const historyPage=ref(1)
const visibleHistory=computed(()=>props.history.slice((historyPage.value-1)*20,historyPage.value*20))
const historyBook=(entry:ReadingHistoryEntry)=>props.books.find(b=>b.id===entry.bookId)
const ordered = computed(() => recentBooks(props.books, props.activeBookId))
const recent = computed(() => ordered.value.find(b => b.lastReadAt || b.id === props.activeBookId))
const group=ref<string|null>(null),sort=ref<ShelfSort>('recent')
const groups=computed(()=>shelfGroups(props.books))
watch(groups,list=>{if(group.value!==null&&group.value!==''&&!list.includes(group.value))group.value=null})
const visible = computed(() => filteredBooks(props.books,props.activeBookId,filter.value,group.value,sort.value))
const shelfPage=ref(1),shelfPages=computed(()=>pageCount(visible.value.length,SHELF_PAGE_SIZE))
const pagedBooks=computed(()=>pageItems(visible.value,shelfPage.value,SHELF_PAGE_SIZE))
watch([filter,group,sort],()=>{shelfPage.value=1})
watch(shelfPages,max=>{shelfPage.value=Math.min(max,shelfPage.value)})
const chapterTitle = (b: Book) => b.chapters[chapterIndexOf(b,b.position.chapterId)]?.title ?? '尚未阅读'
const lastRead = (b: Book) => b.lastReadAt ? new Date(b.lastReadAt).toLocaleString('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : ''
</script>

<template>
  <section class="shelf" aria-label="独立书架">
    <div class="shelf-header">
      <div><h1>书架</h1><p class="muted">{{books.length}} 本书 · {{sourceCount}} 个书源</p></div>
      <div class="shelf-actions">
        <button class="primary" :disabled="busy" @click="emit('import')">＋ 导入 TXT/EPUB</button>
        <button @click="emit('sources')">书源管理</button>
        <button @click="emit('search')">在线搜索</button>
        <button @click="showHistory=!showHistory">阅读历史</button>
      </div>
    </div>
    <section v-if="showHistory" class="history-panel" aria-label="阅读历史">
      <div class="section-title">阅读历史（{{history.length}}） <button :disabled="!history.length" @click="emit('historyClear');historyPage=1">清除历史</button></div>
      <p v-if="!history.length" class="muted">暂无本地阅读记录。</p>
      <div v-for="entry in visibleHistory" :key="entry.id" class="history-row">
        <div><strong>{{entry.title}}</strong><small>{{entry.chapterTitle}} · {{new Date(entry.openedAt).toLocaleString('zh-CN')}}</small></div>
        <button :disabled="!canOpenHistory(entry,historyBook(entry))" @click="emit('historyOpen',entry)">{{canOpenHistory(entry,historyBook(entry))?'跳转':'旧位置失效'}}</button>
      </div>
      <div v-if="history.length>20" class="source-tools"><button :disabled="historyPage<=1" @click="historyPage--">上一页</button><button :disabled="historyPage*20>=history.length" @click="historyPage++">下一页</button></div>
    </section>
    <div v-if="recent" class="recent-book">
      <div><small>继续阅读</small><h2>{{recent.title}}</h2><p class="muted">{{chapterTitle(recent)}} · {{bookProgress(recent)}}%</p></div>
      <button class="primary" @click="emit('open',recent)">继续阅读 ›</button>
    </div>
    <div class="shelf-list-heading"><h2>全部书籍</h2><div class="source-tools">
      <input v-model="filter" aria-label="筛选书架" placeholder="筛选书名／作者">
      <select v-model="group" aria-label="书架分组"><option :value="null">全部分组</option><option value="">未分组</option><option v-for="g in groups" :key="g" :value="g">{{g}}</option></select>
      <select v-model="sort" aria-label="书架排序"><option value="recent">最近阅读</option><option value="title">书名</option><option value="author">作者</option><option value="progress">阅读进度</option></select>
    </div></div>
    <div v-if="!books.length" class="shelf-empty">
      <strong>书架还是空的</strong><p class="muted">导入本地 TXT/EPUB，或从已配置的书源搜索书籍。</p>
      <button class="primary" :disabled="busy" @click="emit('import')">导入第一本书</button>
    </div>
    <p v-else-if="!visible.length" class="shelf-empty muted">没有匹配的书籍。</p>
    <div v-else class="shelf-list">
      <article v-for="b in pagedBooks" :key="b.id" class="shelf-book">
        <button class="shelf-book-main" @click="emit('open',b)" :aria-label="'阅读 '+b.title">
          <span class="book-symbol">{{b.kind==='local'?(b.format==='epub'?'EPUB':'TXT'):'WEB'}}</span>
          <span class="shelf-book-info"><strong>{{b.title}}</strong><small>{{b.author || (b.kind==='local'?'本地书籍':'在线书籍')}} · {{b.chapters.length}} 个阅读段</small><small class="shelf-current">{{chapterTitle(b)}}<template v-if="lastRead(b)"> · {{lastRead(b)}}</template></small></span>
          <span class="shelf-progress"><progress :value="bookProgress(b)" max="100"></progress><small>{{bookProgress(b)}}%</small></span>
          <span class="shelf-arrow" aria-hidden="true">›</span>
        </button>
        <input class="shelf-group" :value="b.group||''" :aria-label="'分组 '+b.title" maxlength="80" placeholder="未分组" @change="emit('group',b,($event.target as HTMLInputElement).value)">
        <button class="shelf-remove"  :aria-label="'移除 '+b.title" title="移除书籍" @click="emit('remove',b)">×</button>
      </article>
      <div v-if="shelfPages>1" class="source-tools"><button :disabled="shelfPage<=1" @click="shelfPage--">上一页</button><small>{{shelfPage}} / {{shelfPages}} 页 · {{visible.length}} 本</small><button :disabled="shelfPage>=shelfPages" @click="shelfPage++">下一页</button></div>
    </div>
  </section>
</template>
