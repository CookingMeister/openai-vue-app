<script setup>
import { onBeforeUnmount } from 'vue'

// Two soft lights that travel around the edge of the positioned parent. They fade
// in and out as `active` changes.
defineProps({
    active: { type: Boolean, required: true },
})

// Beyond this many pixels around, a lap takes longer, or the lights would race
// along the sides of a long answer.
const FULL_SPEED_EDGE = 2400

const observer = new ResizeObserver(([{ target }]) => {
    const edge = 2 * (target.offsetWidth + target.offsetHeight)
    const rate = Math.min(1, FULL_SPEED_EDGE / edge)
    for (const light of target.children) {
        light.getAnimations().forEach((animation) => animation.updatePlaybackRate(rate))
    }
})

onBeforeUnmount(() => observer.disconnect())
</script>

<template>
    <Transition name="streaming-border" appear @enter="(el) => observer.observe(el)"
        @after-leave="observer.disconnect()">
        <div v-if="active" class="streaming-border" aria-hidden="true">
            <span></span>
            <span></span>
        </div>
    </Transition>
</template>

<style scoped>
/* The mask leaves only the edge, as wide as the padding. */
.streaming-border {
    position: absolute;
    inset: 0;
    padding: 1.5px;
    overflow: hidden;
    border-radius: inherit;
    pointer-events: none;
    background: rgba(129, 138, 214, 0.3);
    mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
}

.streaming-border span {
    position: absolute;
    width: 260px;
    height: 260px;
    background: radial-gradient(closest-side, rgb(152, 160, 232), rgba(129, 138, 214, 0.5) 45%, transparent);
    offset-path: inset(0 round 6px);
    offset-rotate: 0deg;
    animation: travel 6s linear infinite;
}

/* Half a lap behind the first. */
.streaming-border span + span {
    animation-delay: -3s;
}

@keyframes travel {
    to {
        offset-distance: 100%;
    }
}

.streaming-border-enter-active {
    transition: opacity 0.8s ease-out;
}

.streaming-border-leave-active {
    transition: opacity 1.4s ease-in-out;
}

.streaming-border-enter-from,
.streaming-border-leave-to {
    opacity: 0;
}

/* The still outline is enough for anyone who has asked for less motion. */
@media (prefers-reduced-motion: reduce) {
    .streaming-border span {
        display: none;
    }
}
</style>
