<script setup lang="ts">
import {computed} from 'vue'
import {readerParagraphs} from './readerParagraphs'
const props=defineProps<{text?:string;spacing:number}>()
const paragraphs=computed(()=>props.spacing>0?readerParagraphs(props.text??''):undefined)
</script>
<template>
  <article v-if="paragraphs" class="text"><span v-for="p in paragraphs" :key="p.start" class="reader-paragraph" :data-start="p.start" :data-end="p.end" :style="{marginBottom:p.breaks?'calc(var(--paragraph-gap) + '+Math.min(p.breaks-1,8)+'em)':'0'}">{{p.text}}</span></article>
  <article v-else class="text">{{text}}</article>
</template>
