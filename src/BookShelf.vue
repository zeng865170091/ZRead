<script setup lang="ts">
import { computed, ref } from 'vue'
import { bookProgress, recentBooks, type Book } from './models'
const props = defineProps<{ books: Book[]; activeBookId: string; busy: boolean; sourceCount: number }>()
const emit = defineEmits<{ open: [book: Book]; remove: [book: Book]; import: []; sources: []; search: [] }>()
const filter = ref('')
const ordered = computed(() => recentBooks(props.books, props.activeBookId))
const recent = computed(() => ordered.value.find(b => b.lastReadAt || b.id === props.activeBookId))
const visible = computed(() => {
  const term = filter.value.trim().toLowerCase()
  return ordered.value.filter(b => !term || (b.title + ' ' + b.author).toLowerCase().includes(term))
})
const chapterTitle = (b: Book) => b.chapters.find(c => c.id === b.position.chapterId)?.title ?? '尚未阅读'
const lastRead = (b: Book) => b.lastReadAt ? new Date(b.lastReadAt).toLocaleString('zh-CN', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : ''
</script>

<template>
  <section class="shelf" aria-label="独立书架">
    <div class="shelf-header">
      <div><h1>书架</h1><p class="muted">{{books.length}} 本书 · {{sourceCount}} 个书源</p></div>
      <div class="shelf-actions">
        <button class="primary" :disabled="busy" @click="emit('import')">＋ 导入 TXT</button>
        <button @click="emit('sources')">书源管理</button>
        <button @click="emit('search')">在线搜索</button>
      </div>
    </div>
    <div v-if="recent" class="recent-book">
      <div><small>继续阅读</small><h2>{{recent.title}}</h2><p class="muted">{{chapterTitle(recent)}} · {{bookProgress(recent)}}%</p></div>
      <button class="primary" @click="emit('open',recent)">继续阅读 ›</button>
    </div>
    <div class="shelf-list-heading"><h2>全部书籍</h2><input v-model="filter" aria-label="筛选书架" placeholder="筛选书名／作者"></div>
    <div v-if="!books.length" class="shelf-empty">
      <strong>书架还是空的</strong><p class="muted">导入本地 TXT，或从已配置的书源搜索书籍。</p>
      <button class="primary" :disabled="busy" @click="emit('import')">导入第一本书</button>
    </div>
    <p v-else-if="!visible.length" class="shelf-empty muted">没有匹配的书籍。</p>
    <div v-else class="shelf-list">
      <article v-for="b in visible" :key="b.id" class="shelf-book">
        <button class="shelf-book-main" @click="emit('open',b)" :aria-label="'阅读 '+b.title">
          <span class="book-symbol">{{b.kind==='local'?'TXT':'WEB'}}</span>
          <span class="shelf-book-info"><strong>{{b.title}}</strong><small>{{b.author || (b.kind==='local'?'本地书籍':'在线书籍')}} · {{b.chapters.length}} 个阅读段</small><small class="shelf-current">{{chapterTitle(b)}}<template v-if="lastRead(b)"> · {{lastRead(b)}}</template></small></span>
          <span class="shelf-progress"><progress :value="bookProgress(b)" max="100"></progress><small>{{bookProgress(b)}}%</small></span>
          <span class="shelf-arrow" aria-hidden="true">›</span>
        </button>
        <button class="shelf-remove" :aria-label="'移除 '+b.title" title="移除书籍" @click="emit('remove',b)">×</button>
      </article>
    </div>
  </section>
</template>
