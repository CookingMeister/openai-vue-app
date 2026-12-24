import { computed, ref } from 'vue'

import { useToasts } from '@/composables/useToasts.js'
import { MAX_IMAGES, prepareImage } from '@/utils/attachedImages.js'
import { nextNodeId } from '@/utils/messageTree.js'

// The images waiting in the message box for the next question.
const draftImages = ref([])
const preparing = ref(0)

export const useDraftImages = () => {
    const { showToast } = useToasts()

    const addImages = async (files) => {
        const room = MAX_IMAGES - draftImages.value.length - preparing.value
        const chosen = files.slice(0, Math.max(0, room))

        if (files.length > chosen.length) {
            showToast(`A question can have up to ${MAX_IMAGES} images.`, { type: 'warning' })
        }

        preparing.value += chosen.length
        for (const file of chosen) {
            try {
                const image = await prepareImage(file)
                draftImages.value.push({
                    ...image,
                    id: nextNodeId(),
                    name: file.name || 'image',
                    url: URL.createObjectURL(image.blob),
                })
            } catch (err) {
                showToast(`Could not add ${file.name || 'the image'}: ${err.message}`, { type: 'error' })
            } finally {
                preparing.value -= 1
            }
        }
    }

    const removeImage = (id) => {
        const image = draftImages.value.find((i) => i.id === id)
        if (image) URL.revokeObjectURL(image.url)
        draftImages.value = draftImages.value.filter((i) => i.id !== id)
    }

    // Hands the images over to the question they are sent with, which shows them with an
    // address of its own.
    const takeImages = () => {
        const images = draftImages.value.map(({ url, ...image }) => {
            URL.revokeObjectURL(url)
            return image
        })
        draftImages.value = []
        return images
    }

    return {
        draftImages,
        isPreparing: computed(() => preparing.value > 0),
        addImages,
        removeImage,
        takeImages,
    }
}

export default useDraftImages
