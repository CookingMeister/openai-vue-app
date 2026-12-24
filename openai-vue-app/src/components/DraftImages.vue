<script setup>
import { useDraftImages } from '@/composables/useDraftImages.js'

// The images waiting in the message box, each with a button to take it out again.
const { draftImages, isPreparing, removeImage } = useDraftImages()
</script>

<template>
    <ul v-if="draftImages.length || isPreparing" class="draft-images" aria-label="Images for the next question">
        <li v-for="image in draftImages" :key="image.id">
            <img :src="image.url" :alt="image.name" />
            <button type="button" :aria-label="`Remove ${image.name}`" @click="removeImage(image.id)">
                <i class="bi bi-x" aria-hidden="true"></i>
            </button>
        </li>
        <li v-if="isPreparing" class="preparing" role="status">Adding…</li>
    </ul>
</template>

<style scoped>
.draft-images {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0 0 12px;
    padding: 0;
    list-style: none;
}

li {
    position: relative;
    display: flex;
    align-items: center;
    height: 64px;
}

img {
    width: 64px;
    height: 64px;
    object-fit: cover;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
}

button {
    position: absolute;
    top: -7px;
    right: -7px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 50%;
    background: var(--bg-secondary);
    color: var(--text-secondary);
}

button:hover,
button:focus-visible {
    border-color: var(--bg-bot);
    color: var(--text-primary);
}

.preparing {
    color: var(--text-secondary);
    font-size: 0.8rem;
}
</style>
