<script setup>
// The images that came with a question, above its text.
defineProps({
    images: { type: Array, required: true },
})

const MAX_WIDTH = 260
const MAX_HEIGHT = 220

// A plain length, known before the image is loaded. The bubble is as wide as what is in
// it, and would leave room for the full size of an image that only CSS makes smaller.
const shownWidth = ({ width, height }) =>
    `${Math.round(width * Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height))}px`
</script>

<template>
    <div class="question-images">
        <template v-for="image in images" :key="image.id">
            <a v-if="image.url" :href="image.url" target="_blank" rel="noopener"
                :style="{ width: shownWidth(image) }"
                :aria-label="`Open ${image.name} at full size in a new tab`">
                <img :src="image.url" :alt="image.name" :width="image.width" :height="image.height" />
            </a>
            <em v-else-if="image.isMissing" class="small">{{ image.name }} is no longer stored in this browser.</em>
        </template>
    </div>
</template>

<style scoped>
.question-images {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
}

a {
    max-width: 100%;
}

img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: var(--radius-sm);
    cursor: zoom-in;
}
</style>
