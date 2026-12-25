<template>
    <div class="d-flex vh-100 app-shell" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
        <aside :class="['chat-sidebar', sidebarOpen ? 'is-open' : 'closed']">
            <div class="sidebar-top">
                <button class="btn btn-outline-secondary sidebar-toggle-btn" type="button"
                    aria-label="Toggle Sidebar" :aria-expanded="String(sidebarOpen)"
                    v-bs-tooltip="sidebarOpen ? '' : 'Toggle Sidebar'"
                    @click="toggleSidebar">
                    <i class="bi bi-list" aria-hidden="true"></i>
                </button>

                <div class="d-flex align-items-center sidebar-new-chat-row">
                    <button class="btn btn-outline-secondary new-chat-btn" type="button"
                        aria-label="New Chat" v-bs-tooltip="sidebarOpen ? '' : 'New Chat'"
                        @click="onNewChat" :disabled="busy">
                        <i class="bi bi-plus-lg" aria-hidden="true"></i>
                    </button>
                    <span class="sidebar-title-text">New Chat</span>
                </div>

                <div v-if="sidebarOpen" class="chat-search" role="search">
                    <i class="bi bi-search" aria-hidden="true"></i>
                    <input ref="searchInput" v-model="chatSearch" type="search" placeholder="Search chats"
                        aria-label="Search chats" aria-keyshortcuts="Control+K Meta+K" autocomplete="off"
                        @keydown.enter.prevent="onSearchEnter" @keydown.esc="chatSearch = ''" />
                </div>
                <button v-else class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="Search chats" v-bs-tooltip="'Search chats (Ctrl+K)'" @click="focusSearch">
                    <i class="bi bi-search" aria-hidden="true"></i>
                </button>
            </div>

            <div class="sidebar-scroll-area">
                <ChatList ref="chatList" :query="searchedFor" @open="onOpenConversation" @rename="onRenameConversation"
                    @export="onExportConversation" @delete="onDeleteConversation" />
            </div>

            <div class="sidebar-bottom">
                <button class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="Backup and restore" v-bs-tooltip="'Backup and restore'"
                    :disabled="busy" @click="showBackup = true">
                    <i class="bi bi-archive" aria-hidden="true"></i>
                </button>
                <button class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="Connections" v-bs-tooltip="'Connections'"
                    :disabled="!modelsLoaded || discovering || busy" @click="showConnections = true">
                    <i class="bi bi-plug" aria-hidden="true"></i>
                </button>
                <button class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="Personas" v-bs-tooltip="'Personas'"
                    :disabled="!registry.personaLimits || busy" @click="showPersonas = true">
                    <i class="bi bi-person-badge" aria-hidden="true"></i>
                </button>
                <button class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="Image Settings" v-bs-tooltip="'Image Settings'" @click="openImageSettings">
                    <i class="bi bi-image" aria-hidden="true"></i>
                </button>
                <button class="btn btn-outline-secondary sidebar-settings-btn" type="button"
                    aria-label="RAG Settings" v-bs-tooltip="'RAG Settings'" @click="openRagSettings">
                    <i class="bi bi-gear" aria-hidden="true"></i>
                </button>
            </div>
        </aside>

        <div v-if="sidebarOpen" class="sidebar-backdrop d-lg-none" @click="sidebarOpen = false"></div>

        <div class="chat-main d-flex flex-column flex-fill min-w-0">
        <header class="app-header">
            <div class="chat-wrapper">
                <div class="d-flex justify-content-between align-items-center p-3">
                    <div class="d-flex align-items-center gap-2">
                        <div v-if="modelsLoaded" class="dropdown model-control">
                            <button type="button" class="btn model-control-btn" data-bs-toggle="dropdown"
                                data-bs-auto-close="true" aria-expanded="false" :disabled="busy">
                                <span class="model-control-icon">
                                    <ProviderIcon :provider="provider" />
                                </span>

                                <span class="model-control-copy">
                                    <span class="model-control-title">{{ activeModel?.label }}</span>
                                    <span class="model-control-meta">{{ modelMetaLine }}</span>
                                </span>

                                <i class="bi bi-chevron-down model-control-chevron"></i>
                            </button>

                            <div class="dropdown-menu dropdown-menu-start shadow-sm model-control-menu">
                                <div class="model-control-section" @click.stop>
                                    <label for="provider" class="model-control-section-title">Provider</label>
                                    <div class="d-flex gap-1">
                                        <select id="provider" class="form-select form-select-sm"
                                            :value="pendingProvider" :disabled="discovering || busy"
                                            @change="discoverModels($event.target.value)">
                                            <option v-for="p in providers" :key="p.id" :value="p.id">
                                                {{ p.label }}
                                            </option>
                                        </select>
                                        <button v-if="pendingProvider !== 'openai'" type="button"
                                            class="btn btn-sm btn-outline-secondary" aria-label="Refresh models"
                                            :disabled="discovering || busy" @click="discoverModels(pendingProvider)">
                                            <i class="bi bi-arrow-clockwise" aria-hidden="true"></i>
                                        </button>
                                    </div>
                                    <!-- One line at a time, so the menu keeps its shape. -->
                                    <div v-if="discoveryError" role="alert" class="model-control-note text-danger">{{ discoveryError }}</div>
                                    <div v-else-if="discovering" role="status" class="model-control-note">Loading models…</div>
                                    <div v-else-if="pendingProvider !== provider" class="model-control-note">
                                        Choose a model below to switch.
                                    </div>
                                    <div v-else-if="pendingProvider !== 'openai'" class="model-control-note">
                                        Refresh to see which models are loaded.
                                    </div>
                                </div>
                                <!-- Outside the section above: this click should close the menu. -->
                                <button type="button" class="btn btn-sm btn-outline-secondary model-control-connections"
                                    :disabled="discovering || busy" @click="showConnections = true">
                                    <i class="bi bi-plug me-1" aria-hidden="true"></i>Connections &amp; token budgets
                                </button>

                                <div class="model-control-divider"></div>

                                <div class="model-control-section">
                                    <div class="model-control-section-title">Models</div>
                                    <div class="model-options-list">
                                        <div v-for="m in choices" :key="m.key" class="model-option-row">
                                            <button type="button" :disabled="busy"
                                                :class="['model-option', isActiveChoice(m) ? 'active' : '']"
                                                @click="setModel(m.key)">
                                                <span class="model-option-title">
                                                    {{ m.label }}
                                                    <small v-if="m.loaded" class="model-option-loaded">{{ loadedLabel(m) }}</small>
                                                </span>
                                                <i v-if="isActiveChoice(m)"
                                                    class="bi bi-check2 model-option-check"></i>
                                            </button>
                                            <!-- Stays open on click: the row shows the result. -->
                                            <button v-if="m.loaded && canUnload" type="button" class="model-eject"
                                                :aria-label="`Eject ${m.label}`" v-bs-tooltip="'Eject: free its memory'"
                                                :disabled="busy || ejecting" @click.stop="ejectModel(m)">
                                                <i class="bi bi-eject" aria-hidden="true"></i>
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <template v-if="supportsReasoning">
                                    <div class="model-control-divider"></div>
                                    <div class="model-control-section">
                                        <div class="d-flex align-items-center justify-content-between mb-2">
                                            <div class="model-control-section-title mb-0">Reasoning</div>
                                            <span class="model-control-hint">Per model</span>
                                        </div>
                                        <div class="reasoning-chip-group">
                                            <button v-for="opt in reasoningOptions" :key="opt" type="button"
                                                :class="['reasoning-chip', opt === activeReasoning ? 'active' : '']"
                                                @click="setReasoning(opt)">
                                                {{ reasoningLabel(opt) }}
                                            </button>
                                        </div>
                                    </div>
                                </template>

                                <template v-if="isLocal && (!thinkingOptions || thinkingOptions.length)">
                                    <div class="model-control-divider"></div>
                                    <div class="model-control-section">
                                        <div class="d-flex align-items-center justify-content-between mb-2">
                                            <div class="model-control-section-title mb-0">Thinking</div>
                                            <span class="model-control-hint">Per model</span>
                                        </div>
                                        <div class="reasoning-chip-group">
                                            <button type="button" :disabled="busy"
                                                :class="['reasoning-chip', activeThinking === null ? 'active' : '']"
                                                @click="setThinking(null)">
                                                {{ defaultThinkingLabel }}
                                            </button>
                                            <button v-for="opt in thinkingOptions || []" :key="String(opt)"
                                                type="button" :disabled="busy"
                                                :class="['reasoning-chip', opt === activeThinking ? 'active' : '']"
                                                @click="setThinking(opt)">
                                                {{ thinkingLabel(opt) }}
                                            </button>
                                            <!-- Stays open on click: the options appear right here. -->
                                            <button v-if="!thinkingOptions" type="button" class="reasoning-chip"
                                                :disabled="busy || checkingThinking" @click.stop="checkThinking">
                                                {{ checkingThinking ? 'Checking…' : 'Check options' }}
                                            </button>
                                        </div>
                                    </div>
                                </template>

                                <div class="model-control-divider"></div>

                                <div v-if="isLocal" class="model-control-section-title text-break">
                                    Active: <span class="text-none">{{ activeModel?.label }}</span>
                                </div>
                                <div class="model-control-footer">
                                    <div class="model-stat-card">
                                        <div class="model-stat-content">
                                            <span class="model-stat-label">Context</span>
                                            <span class="model-stat-value">
                                                {{ contextLabel }}
                                            </span>
                                        </div>
                                    </div>
                                    <div class="model-stat-card">
                                        <div class="model-stat-content">
                                            <span class="model-stat-label">{{ isLocal && !ollamaBudget ? 'Reserved' : 'Output' }}</span>
                                            <span class="model-stat-value">
                                                {{ formatCompactTokens(activeModel?.defaultMax || 0) }}
                                            </span>
                                        </div>
                                    </div>
                                    <div class="model-stat-card">
                                        <div class="model-stat-content">
                                            <span class="model-stat-label">{{ isLocal ? 'Thinking' : 'Reasoning' }}</span>
                                            <span class="model-stat-value">{{ reasoningStat }}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div v-if="modelsLoaded" class="dropdown persona-control">
                            <button type="button" class="btn persona-btn" data-bs-toggle="dropdown"
                                aria-expanded="false" :aria-label="`Persona: ${activePersona.name}`" :disabled="busy">
                                <i class="bi bi-person-badge" aria-hidden="true"></i>
                                <span class="persona-name">{{ activePersona.name }}</span>
                            </button>
                            <ul class="dropdown-menu shadow">
                                <li v-for="p in personas" :key="p.id">
                                    <button type="button" class="dropdown-item d-flex justify-content-between gap-2"
                                        :aria-pressed="String(p.id === activePersona.id)" @click="onChoosePersona(p.id)">
                                        <span class="text-truncate">{{ p.name }}</span>
                                        <i v-if="p.id === activePersona.id" class="bi bi-check2" aria-hidden="true"></i>
                                    </button>
                                </li>
                            </ul>
                        </div>
                    </div>

                    <div class="d-flex align-items-center gap-3">
                        <div v-if="serverIsMissing" id="connectionStatus" role="status"
                            class="d-flex align-items-center gap-2">
                            <div class="status-dot bg-danger ms-2 me-1"></div>
                            <small class="connection-text">Cannot reach the server</small>
                        </div>
                        <button class="btn btn-outline-secondary header-btn" type="button"
                            aria-label="Export as Markdown"
                            v-bs-tooltip="{ title: 'Export as Markdown', placement: 'bottom' }"
                            :disabled="!currentConversation || busy" @click="onExportConversation(currentConversation)">
                            <i class="bi bi-filetype-md" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>
            </div>
        </header>

        <main class="flex-fill">
            <div class="chat-wrapper flex-fill">
                <div ref="chatContainer" id="chatContainer" class="chat-container flex-fill p-3"
                    @scroll.passive="onChatScroll">
                    <div v-if="!messages.length" class="empty-chat">
                        <h1>What can I help with?</h1>
                        <p v-if="!isNarrow">Drop an image or a document to ask about it, or press Ctrl+K to find an earlier chat.</p>
                    </div>
                    <div v-for="(msg, idx) in messages" :key="msg.id" :data-message="msg.id"
                        :class="['d-flex', 'align-items-start', 'gap-3', 'mb-4', 'message-fade-in', msg.role === 'user' ? 'flex-row-reverse' : '', foundMessageId === msg.id ? 'is-found' : '']">
                        <div :class="['chat-avatar', 'flex-shrink-0', msg.role === 'user' ? 'bg-secondary' : '']">
                            <svg v-if="msg.role === 'user'" xmlns="http://www.w3.org/2000/svg" width="18" height="18"
                                viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                                stroke-linecap="round" stroke-linejoin="round" class="text-white">
                                <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                                <circle cx="12" cy="7" r="4" />
                            </svg>
                            <svg v-else xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
                                fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
                                stroke-linejoin="round" class="text-white">
                                <path d="M12 8V4H8" />
                                <rect width="16" height="12" x="4" y="8" rx="2" />
                                <path d="M2 14h2" />
                                <path d="M20 14h2" />
                                <path d="M15 13v2" />
                                <path d="M9 13v2" />
                            </svg>
                        </div>
                        <div :class="['message-col', msg.role === 'user' ? 'user-col' : 'bot-col']">
                            <div
                                :class="['message-bubble', msg.role === 'user' ? 'user-message' : 'bot-message', 'p-3', 'rounded', msg.streaming ? 'streaming' : '']">
                                <template v-if="msg.role === 'bot'">
                                    <StreamingBorder :active="!!msg.streaming && !!msg.content && !msg.isImage" />
                                    <div>
                                        <div v-if="msg.isImage && msg.imageUrl"
                                            class="img-block-wrapper position-relative d-inline-block mb-2">
                                            <a :href="msg.imageUrl" target="_blank" rel="noopener"
                                                v-bs-tooltip="'Open full size in a new tab'">
                                                <img :src="msg.imageUrl" :alt="msg.imagePrompt || ''"
                                                    :class="['img-fluid', 'rounded', 'shadow-sm', 'chat-image', editingImage?.id === msg.imageId ? 'is-editing' : '']" />
                                            </a>

                                            <!-- Edit button (left of download button): aims the next
                                                 composer prompt at this image. -->
                                            <button class="btn btn-outline-secondary img-download-btn"
                                                style="position: absolute; top: 8px; right: 48px; opacity: 0.8; z-index: 21;"
                                                @click="beginImageEdit(msg.imageInfo)" :disabled="!msg.imageUrl"
                                                aria-label="Edit image" v-bs-tooltip="'Edit image'">
                                                <i class="bi bi-pencil"></i>
                                            </button>

                                            <!-- Download button: -->
                                            <button class="btn btn-outline-secondary img-download-btn"
                                                style="position: absolute; top: 8px; right: 8px; opacity: 0.8; z-index: 20;"
                                                @click="downloadImage(msg.imageUrl, msg.imagePrompt)"
                                                aria-label="Download image" v-bs-tooltip="'Download image'">
                                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"
                                                    fill="currentColor" class="bi bi-download" viewBox="0 0 16 16">
                                                    <path
                                                        d="M.5 9.9V14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V9.9a.5.5 0 0 0-1 0V14a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V9.9a.5.5 0 0 0-1 0z" />
                                                    <path
                                                        d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793l-2.146-2.147a.5.5 0 0 0-.708.708l3 3z" />
                                                </svg>
                                            </button>
                                            <div v-if="msg.imagePrompt" class="small ms-2 mt-2 image-caption">
                                                {{ msg.imagePrompt }}
                                            </div>
                                        </div>
                                        <!-- Image request in flight: no tokens arrive to stream, so
                                             the bubble waits on the same dots the text path uses.
                                             An error sets msg.html and falls through below. -->
                                        <div v-else-if="isImagePending(msg)" class="message-content small">
                                            <output class="typing-dots"
                                                :aria-label="msg.content || 'Generating image'">
                                                <span class="typing-dot" aria-hidden="true"></span>
                                                <span class="typing-dot" aria-hidden="true"></span>
                                                <span class="typing-dot" aria-hidden="true"></span>
                                            </output>
                                        </div>
                                        <template v-else-if="msg.streaming">
                                            <!-- What it is waiting for is in the footer's status line. -->
                                            <div v-if="!msg.content" class="message-content small">
                                                <output class="typing-dots" aria-label="Waiting for response">
                                                    <span class="typing-dot" aria-hidden="true"></span>
                                                    <span class="typing-dot" aria-hidden="true"></span>
                                                    <span class="typing-dot" aria-hidden="true"></span>
                                                </output>
                                            </div>
                                            <div v-else class="message-content small"
                                                v-stream-markdown="msg.content"></div>
                                        </template>
                                        <div v-else class="message-content small" v-html="msg.html" v-code-enhance></div>
                                        <div v-if="msg.stats?.unfinished" class="small mt-2 text-warning" role="status">
                                            The model still wanted to search after its last search, so the answer may
                                            be incomplete. Ask it to continue.
                                        </div>
                                        <div v-if="!msg.streaming && (msg.stats?.truncated || msg.retryWithoutThinking || canContinue(msg))"
                                            class="small mt-2" role="status">
                                            <div v-if="msg.stats?.truncated" class="text-warning mb-2">
                                                <!-- The app sends a local model no limit but the user's own. -->
                                                <template v-if="msg.stats.outputLimit && canAdjustBudget(msg)">
                                                    The answer stopped at
                                                    {{ msg.stats.outputLimit.toLocaleString() }} tokens, the limit in your
                                                    custom token budget for this model. It may be incomplete.
                                                </template>
                                                <template v-else>
                                                    The answer stopped at a length limit and may be incomplete.
                                                    <template v-if="msg.stats.outputLimit">
                                                        Max output: {{ msg.stats.outputLimit.toLocaleString() }} tokens.
                                                    </template>
                                                </template>
                                            </div>
                                            <button v-if="canContinue(msg)" type="button"
                                                class="btn btn-sm btn-outline-secondary me-2" :disabled="busy"
                                                @click="onContinueAnswer(msg)">
                                                Continue
                                            </button>
                                            <button v-if="canAdjustBudget(msg)"
                                                type="button" class="btn btn-sm btn-outline-secondary"
                                                :disabled="busy || discovering" @click="showConnections = true">
                                                Adjust token budget
                                            </button>
                                        </div>
                                        <div v-if="msg.citations?.length" class="response-citations small">
                                            <span class="citations-label">Sources:</span>
                                            <template v-for="c in msg.citations" :key="c.idx">
                                                <a v-if="c.url" class="citation-chip" :href="c.url" target="_blank"
                                                    rel="noopener noreferrer nofollow" v-bs-tooltip="c.url">
                                                    [{{ c.idx }}] {{ c.title }}
                                                </a>
                                                <span v-else class="citation-chip"
                                                    v-bs-tooltip="`chunk ${c.chunkIndex} - similarity ${c.similarity.toFixed(3)}`">
                                                    [{{ c.idx }}] {{ c.source }}
                                                </span>
                                            </template>
                                        </div>
                                        <div v-if="msg.webSearch" class="web-search-note small">
                                            <i class="bi bi-globe2" aria-hidden="true"></i>
                                            {{ WEB_SEARCH_NOTES[msg.webSearch] }}
                                        </div>
                                        <div v-if="!msg.streaming && !isImagePending(msg)"
                                            class="message-actions">
                                            <fieldset v-if="branchCount(msg.id) > 1" class="branch-nav">
                                                <legend class="visually-hidden">Answer versions</legend>
                                                <button type="button" class="msg-action"
                                                    v-bs-tooltip="{ title: 'Previous version', placement: 'bottom' }"
                                                    aria-label="Previous version" :disabled="busy"
                                                    @click="onSelectBranch(msg, -1)">
                                                    <i class="bi bi-chevron-left"></i>
                                                </button>
                                                <span class="branch-count">{{ branchIndex(msg.id) }}/{{
                                                    branchCount(msg.id) }}</span>
                                                <button type="button" class="msg-action"
                                                    v-bs-tooltip="{ title: 'Next version', placement: 'bottom' }"
                                                    aria-label="Next version" :disabled="busy"
                                                    @click="onSelectBranch(msg, 1)">
                                                    <i class="bi bi-chevron-right"></i>
                                                </button>
                                            </fieldset>
                                            <button type="button" class="msg-action"
                                                v-bs-tooltip="{ title: 'Delete this exchange', placement: 'bottom' }"
                                                aria-label="Delete this exchange" :disabled="busy"
                                                @click="onDeleteMessage(msg)">
                                                <i class="bi bi-trash"></i>
                                            </button>
                                            <button v-if="msg.stats" type="button" class="msg-action"
                                                data-stats-trigger v-bs-tooltip="{ title: 'Response stats', placement: 'bottom' }" aria-label="Response stats"
                                                :aria-expanded="String(openStatsFor === msg.id)"
                                                @click.stop="toggleStats(msg, $event.currentTarget)">
                                                <i class="bi bi-info-circle"></i>
                                            </button>
                                            <!-- A rendered picture has no text to copy, and the button
                                                 on the image itself already downloads it. Keyed on the
                                                 url rather than isImage so a failed image request, which
                                                 is just error text, keeps its copy button. -->
                                            <button v-if="!msg.imageUrl" type="button" class="msg-action"
                                                v-bs-tooltip="{ title: 'Copy answer', placement: 'bottom' }"
                                                aria-label="Copy answer"
                                                @click="onCopyMessage(msg)">
                                                <i :class="copiedMessageId === msg.id ? 'bi bi-check2' : 'bi bi-copy'"></i>
                                            </button>
                                            <button type="button" class="msg-action" v-bs-tooltip="{ title: 'Regenerate', placement: 'bottom' }"
                                                aria-label="Regenerate"
                                                :disabled="busy" @click="onRetryMessage(msg)">
                                                <i class="bi bi-arrow-clockwise"></i>
                                            </button>
                                            <button v-if="isLocal && msg.retryWithoutThinking" type="button"
                                                class="btn btn-sm btn-outline-secondary" :disabled="busy"
                                                @click="canContinue(msg) ? onContinueAnswer(msg, { think: false }) : onRetryMessage(msg, { think: false })">
                                                {{ canContinue(msg) ? 'Continue without thinking' : 'Retry without thinking' }}
                                            </button>
                                            <SurfacePopover v-if="openStatsFor === msg.id && msg.stats"
                                                :class="['stats-popover', statsPlacement.below ? 'below' : '']"
                                                :style="{ maxHeight: `${statsPlacement.maxHeight}px` }">
                                                <div class="ui-surface-pop-title">Response stats</div>
                                                <template v-for="(group, gi) in statsRows(msg.stats)" :key="gi">
                                                    <div v-if="gi" class="ui-surface-pop-divider"></div>
                                                    <div v-for="row in group" :key="row.label"
                                                        class="ui-surface-pop-row">
                                                        <span class="ui-surface-pop-label">{{ row.label }}</span>
                                                        <span :class="['ui-surface-pop-value', row.muted ? 'muted' : '']">{{
                                                            row.value }}</span>
                                                    </div>
                                                </template>
                                            </SurfacePopover>
                                        </div>
                                        <div class="message-timestamp" v-bs-tooltip="longTimestamp(msg.timestamp)">{{
                                            timestamp(msg.timestamp) }}</div>
                                    </div>
                                </template>
                                <template v-else>
                                    <QuestionImages v-if="msg.images?.length" :images="msg.images" />
                                    <div v-if="editingMessageId === msg.id" class="edit-prompt-box">
                                        <textarea class="form-control form-control-sm" rows="3" v-model="editDraft"
                                            aria-label="Edit message" @keydown.esc.prevent="cancelEditPrompt"
                                            @keydown.enter.exact="onEditEnter($event, msg)"></textarea>
                                        <div class="d-flex justify-content-end gap-2 mt-2">
                                            <button type="button" class="btn btn-sm btn-outline-secondary"
                                                @click="cancelEditPrompt">Cancel</button>
                                            <button type="button" class="btn btn-sm btn-primary"
                                                :disabled="!editDraft.trim()" @click="confirmEditPrompt(msg)">
                                                Send
                                            </button>
                                        </div>
                                    </div>
                                    <template v-else>
                                        <div class="message-content small" style="white-space: pre-wrap">
                                            {{ msg.content }}
                                        </div>
                                    </template>
                                </template>
                            </div>
                            <!-- Switcher and actions share a row so the prompt column keeps its
                                 single line, but the switcher sits outside .user-actions: it has to
                                 stay visible, or an alternative wording would be invisible until
                                 something happened to be hovered. -->
                            <div v-if="msg.role === 'user' && editingMessageId !== msg.id" class="user-action-row">
                                <fieldset v-if="branchCount(msg.id) > 1" class="branch-nav">
                                    <legend class="visually-hidden">Prompt versions</legend>
                                    <button type="button" class="msg-action"
                                        v-bs-tooltip="{ title: 'Previous version', placement: 'bottom' }"
                                        aria-label="Previous version" :disabled="busy"
                                        @click="onSelectBranch(msg, -1)">
                                        <i class="bi bi-chevron-left"></i>
                                    </button>
                                    <span class="branch-count">{{ branchIndex(msg.id) }}/{{ branchCount(msg.id) }}</span>
                                    <button type="button" class="msg-action"
                                        v-bs-tooltip="{ title: 'Next version', placement: 'bottom' }"
                                        aria-label="Next version" :disabled="busy"
                                        @click="onSelectBranch(msg, 1)">
                                        <i class="bi bi-chevron-right"></i>
                                    </button>
                                </fieldset>
                                <div class="message-actions user-actions">
                                    <button type="button" class="msg-action" v-bs-tooltip="{ title: 'Copy prompt', placement: 'bottom' }"
                                        aria-label="Copy prompt"
                                        @click="onCopyMessage(msg)">
                                        <i :class="copiedMessageId === msg.id ? 'bi bi-check2' : 'bi bi-copy'"></i>
                                    </button>
                                    <button type="button" class="msg-action" v-bs-tooltip="{ title: 'Edit and resend', placement: 'bottom' }"
                                        aria-label="Edit and resend"
                                        :disabled="busy" @click="beginEditPrompt(msg)">
                                        <i class="bi bi-pencil"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <button v-if="!isFollowing" type="button" class="btn jump-btn"
                    aria-label="Jump to the latest message" v-bs-tooltip="'Jump to the latest message'"
                    @click="scrollToBottom">
                    <i class="bi bi-arrow-down" aria-hidden="true"></i>
                </button>
            </div>
        </main>

        <footer class="app-header">
            <div class="chat-wrapper px-3 pt-3">
                <div :class="['input-area', 'rounded', 'p-3', activePromptMode ? 'prompt-mode-active' : '', isDropTarget ? 'is-drop-target' : '']">
                    <DraftImages />
                    <div class="row g-2 align-items-center flex-nowrap">
                        <!-- LEFT: actions -->
                        <div class="col-auto">
                            <div class="dropdown dropup position-relative d-inline-block">
                                <button
                                    class="btn btn-outline-secondary d-flex align-items-center justify-content-center action-control-btn control-h-36"
                                    data-bs-toggle="dropdown" data-bs-display="static" data-bs-auto-close="true"
                                    type="button" aria-label="Open control actions">
                                    <i class="bi bi-plus-lg" aria-hidden="true"></i>
                                </button>
                                <ul class="dropdown-menu cursor-pointer shadow">
                                    <li>
                                        <button class="dropdown-item d-flex align-items-center justify-content-between"
                                            type="button" :aria-pressed="String(isWebSearchMode)"
                                            @click="togglePromptMode('web-search')">
                                            <span class="d-flex align-items-center">
                                                <i class="bi bi-globe me-2"></i>
                                                <span class="px-1">Web Search</span>
                                            </span>
                                            <i v-if="isWebSearchMode" class="bi bi-check2 websearch-check"></i>
                                        </button>
                                    </li>
                                    <li><hr class="dropdown-divider" /></li>
                                    <li>
                                        <button class="dropdown-item d-flex align-items-center justify-content-between"
                                            type="button" :disabled="isLocal" :aria-pressed="String(isImageMode)"
                                            @click="togglePromptMode('image')">
                                            <span class="d-flex align-items-center">
                                                <i class="bi bi-image me-2"></i>
                                                <span class="px-1">Create image</span>
                                            </span>
                                            <i v-if="isImageMode" class="bi bi-check2 websearch-check"></i>
                                        </button>
                                    </li>
                                    <li><hr class="dropdown-divider" /></li>
                                    <li>
                                        <button class="dropdown-item" type="button"
                                            @click="questionImageInput?.click()">
                                            <i class="bi bi-paperclip me-2"></i>Add images to question
                                        </button>
                                    </li>
                                    <li>
                                        <button class="dropdown-item" type="button"
                                            @click="contextFileInput?.click()">
                                            <i class="bi bi-journal-text me-2"></i>Add file as context
                                        </button>
                                    </li>
                                    <li>
                                        <button class="dropdown-item" type="button" :disabled="ragBusy"
                                            @click="embedFileInput?.click()">
                                            <i class="bi bi-file-earmark-arrow-up me-2"></i>Add files for embeddings
                                        </button>
                                    </li>
                                    <li><hr class="dropdown-divider" /></li>
                                    <li>
                                        <button class="dropdown-item dropdown-item-danger" type="button"
                                            @click="onClearDocContext">
                                            <i class="bi bi-x-circle me-2"></i>Delete file context
                                        </button>
                                    </li>
                                </ul>
                            </div>

                            <div v-if="activePromptMode" class="mode-pills">
                                <span class="pill" :data-kind="activePromptMode"
                                    v-bs-tooltip="isLocal ? 'The model\'s search terms go to Exa' : ''">
                                    <span class="pill-icon">
                                        <i :class="isImageMode ? 'bi bi-image' : 'bi bi-globe'"></i>
                                    </span>
                                    <span class="pill-label">{{ isImageMode ? 'Image' : 'Web Search' }}</span>
                                    <button type="button" class="close"
                                        :aria-label="isImageMode ? 'Remove image' : 'Remove web search'"
                                        @click="clearPromptMode">&times;</button>
                                </span>
                                <span v-if="editingImage" class="pill" data-kind="image-edit">
                                    <span class="pill-icon"><i class="bi bi-pencil"></i></span>
                                    <span class="pill-label">Editing image</span>
                                    <button type="button" class="close" aria-label="Stop editing this image"
                                        @click="clearImageEdit">&times;</button>
                                </span>
                            </div>

                            <input ref="questionImageInput" type="file" class="d-none" multiple accept="image/*"
                                aria-label="Images for the question" @change="onPickImages" />
                            <input ref="contextFileInput" type="file" class="d-none" :accept="docAccept"
                                @change="onPickContextFile" />
                            <input ref="embedFileInput" type="file" class="d-none" multiple :accept="docAccept"
                                @change="onPickEmbedFiles" />
                        </div>

                        <!-- CENTER: textarea -->
                        <div class="col">
                            <label for="promptInput" class="visually-hidden">Message</label>
                            <textarea ref="promptInput" id="promptInput"
                                class="form-control message-input w-100"
                                :placeholder="promptPlaceholder" rows="1"
                                v-model="input" @input="autoResize" @keydown="onInputKeydown"
                                @paste="onPaste"></textarea>
                        </div>

                        <!-- RIGHT: context widget + send -->
                        <div class="col-auto d-flex align-items-center gap-2">
                            <div class="context-widget position-relative" :class="contextLevel"
                                role="button" tabindex="0" aria-label="Context estimate"
                                v-bs-tooltip="`${formatCompactTokens(contextUsage.estimatedInput)} of ${contextLabel} tokens in the next question`"
                                @click="showContextDetail = !showContextDetail"
                                @keydown.enter.prevent="showContextDetail = !showContextDetail"
                                @keydown.space.prevent="showContextDetail = !showContextDetail">
                                <div class="context-widget-bar">
                                    <div class="context-widget-bar-fill"
                                        :style="{ width: (contextIsGuess ? 0 : contextUsage.percent).toFixed(1) + '%' }"></div>
                                </div>
                                <div class="context-widget-body">
                                    <span class="context-widget-text">
                                        {{ formatCompactTokens(contextUsage.estimatedInput) }} /
                                        {{ contextLabel }}
                                    </span>
                                </div>

                                <SurfacePopover v-if="showContextDetail" class="context-pop">
                                    <div class="ui-surface-pop-title">Context Estimate</div>
                                    <div class="ui-surface-pop-divider"></div>
                                    <div class="ui-surface-pop-row">
                                        <span>History</span><span>{{ contextUsage.historyTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>System prompt</span><span>{{ contextUsage.systemPromptTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>Draft</span><span>{{ contextUsage.draftTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>Doc context</span><span>{{ contextUsage.docTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>RAG</span><span>{{ contextUsage.ragTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row muted">
                                        <span>Overhead</span><span>{{ contextUsage.wrapperTokens.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-divider"></div>
                                    <div class="ui-surface-pop-row">
                                        <span>Estimated input</span><span>{{ contextUsage.estimatedInput.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>Reserved output</span><span>{{ contextUsage.reservedOutput.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>Planned total</span><span>{{ contextUsage.plannedTotal.toLocaleString() }}</span>
                                    </div>
                                    <div class="ui-surface-pop-row">
                                        <span>Context window</span><span>{{ contextIsGuess ? 'Unknown until loaded' : contextUsage.contextWindow.toLocaleString() }}</span>
                                    </div>
                                    <div v-if="!contextIsGuess" class="ui-surface-pop-row">
                                        <span>Headroom</span><span>{{ contextUsage.remaining.toLocaleString() }}</span>
                                    </div>
                                    <template v-if="!contextIsGuess && contextUsage.historyDropped > 0">
                                        <div class="ui-surface-pop-divider"></div>
                                        <div class="ui-surface-pop-row muted">
                                            <span>Older msgs not sent</span><span>{{ contextUsage.historyDropped }}</span>
                                        </div>
                                    </template>
                                </SurfacePopover>
                            </div>

                            <button id="sendBtn"
                                :disabled="!canStop && (!modelsLoaded || isSending || isPreparingImages || !input.trim())"
                                :class="['btn', 'd-flex', 'align-items-center', 'gap-1', 'control-h-36', canStop ? 'btn-danger' : 'btn-primary']"
                                v-bs-tooltip="canStop ? 'Stop (abort current response)' : ''"
                                @click="onSendOrStop">
                                <i :class="canStop ? 'bi bi-stop-fill' : 'bi bi-send'"></i>
                                <span>{{ canStop ? 'Stop' : 'Send' }}</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div class="d-flex justify-content-between align-items-center py-2 gap-2 flex-wrap">
                    <small id="statusText" role="status" style="color: var(--text-muted)">
                        {{ ragBusy ? ragProgress : status }}
                    </small>
                    <small id="docStatus" style="color: var(--text-muted)">
                        <span v-if="docContext" class="me-2">
                            <i class="bi bi-journal-text"></i> {{ docName }}
                            <template v-if="documentShare">({{ documentShare }})</template>
                        </span>
                        <span v-if="hasEmbeddings">
                            <i class="bi bi-database"></i>
                            {{ searchableSources.length }}/{{ ragSources.length }} embedded
                        </span>
                        <button v-if="outdatedSources.length" type="button" class="btn btn-link btn-sm p-0 ms-2"
                            :disabled="ragBusy" v-bs-tooltip="'Indexed with another embedding model, so not searched'"
                            @click="onReindex">
                            Re-index {{ outdatedSources.length }}
                        </button>
                    </small>
                    <small v-if="messages.length" id="messageCount" style="color: var(--text-muted)">
                        {{ messages.length }} message{{ messages.length === 1 ? '' : 's' }}
                    </small>
                </div>
            </div>
        </footer>
        </div>

    </div>

        <BaseModal v-if="showRenameModal" id="renameChatModal" title="Rename chat" icon="bi-pencil"
            @close="showRenameModal = false">
            <input type="text" class="form-control" v-model="renameDraft" maxlength="80"
                aria-label="Chat name" @keydown.enter.prevent="confirmRename" autocomplete="off" autofocus />
            <template #footer>
                <button type="button" class="btn btn-outline-secondary" @click="showRenameModal = false">
                    Cancel
                </button>
                <button type="button" class="btn btn-primary" :disabled="!renameDraft.trim()"
                    @click="confirmRename">
                    Save
                </button>
            </template>
        </BaseModal>

        <ConnectionSettings v-if="showConnections" @close="showConnections = false" />

        <BackupSettings v-if="showBackup" @close="showBackup = false" @restored="onRestored" />

        <PersonaSettings v-if="showPersonas" @close="showPersonas = false" @use="onChoosePersona" />

        <BaseModal v-if="showImageSettings" id="imageSettingsModal" title="Image Settings" title-tag="h6"
            as="form" @close="showImageSettings = false" @submit="applyImageSettings">
            <div class="row gy-3 gx-3">
                <div class="col-12">
                    <label for="imageSize" class="form-label">Size</label>
                    <select id="imageSize" class="form-select" v-model="imageDraft.size">
                        <option v-for="option in imageSizes" :key="option.value" :value="option.value">
                            {{ option.label }}
                        </option>
                    </select>
                    <div class="form-text">Large sizes cost more and take longer.</div>
                </div>
                <div class="col-12">
                    <label for="imageQuality" class="form-label">Quality</label>
                    <select id="imageQuality" class="form-select" v-model="imageDraft.quality">
                        <option v-for="option in imageQualities" :key="option.value" :value="option.value">
                            {{ option.label }}
                        </option>
                    </select>
                    <div class="form-text">
                        Lower quality costs fewer tokens and returns sooner; the pixel size is unchanged.
                    </div>
                </div>
            </div>
            <template #footer>
                <button type="button" class="btn btn-outline-secondary" @click="showImageSettings = false">
                    Cancel
                </button>
                <button type="submit" class="btn btn-primary">Apply</button>
            </template>
        </BaseModal>

        <BaseModal v-if="showRagSettings" id="ragSettingsModal" title="RAG Settings" title-tag="h6" as="form"
            @close="showRagSettings = false" @submit="applyRagSettings">
            <div class="row gy-2 gx-3">
                <div class="col-12">
                    <label for="embeddingProvider" class="form-label">Embedding Provider</label>
                    <select id="embeddingProvider" class="form-select" v-model="ragDraft.embeddingProvider"
                        :disabled="ragBusy" @change="ragDraft.minSim = draftEmbedder.minSim">
                        <option v-for="p in embeddingProviders" :key="p.id" :value="p.id">{{ p.label }}</option>
                    </select>
                    <div class="form-text">
                        {{ draftEmbedder.privacy }}
                        <span v-if="hasEmbeddings && changesEmbeddingModel" class="text-warning">
                            Files indexed with another model have to be re-indexed to be searched.
                        </span>
                    </div>
                </div>
                <div class="col-6">
                    <label for="ragTopK" class="form-label">Top K</label>
                    <input type="number" class="form-control" id="ragTopK" min="1" max="32" step="1"
                        v-model.number="ragDraft.topK" />
                    <div class="form-text">How many chunks to consider.</div>
                </div>
                <div class="col-6">
                    <label for="ragMinSim" class="form-label">Min Similarity</label>
                    <input type="number" class="form-control" id="ragMinSim" min="0" max="1" step="0.01"
                        v-model.number="ragDraft.minSim" />
                    <div class="form-text">0 &rarr; 1. Good matches score above {{ draftEmbedder.minSim }}.</div>
                </div>
                <div class="col-6">
                    <label for="ragChunkTokens" class="form-label">Chunk Size (tokens)</label>
                    <input type="number" class="form-control" id="ragChunkTokens" min="200" :max="MAX_CHUNK_TOKENS"
                        step="20" v-model.number="ragDraft.chunkingTokens" />
                    <div class="form-text">Max tokens per chunk when creating embeddings.</div>
                </div>
                <div class="col-6">
                    <label for="ragBudgetTokens" class="form-label">Budget Tokens</label>
                    <input type="number" class="form-control" id="ragBudgetTokens" min="1000" max="20000"
                        step="100" v-model.number="ragDraft.budgetTokens" />
                    <div class="form-text">Total tokens across snippets.</div>
                </div>
                <div class="col-6">
                    <label for="ragOverlapTokens" class="form-label">Overlap Tokens</label>
                    <input type="number" class="form-control" id="ragOverlapTokens" min="0" max="1024"
                        step="4" v-model.number="ragDraft.overlapTokens" />
                    <div class="form-text">Tokens to overlap between consecutive chunks.</div>
                </div>
                <div class="col-6">
                    <label for="ragMinSnippetTokens" class="form-label">Min Snippet Tokens</label>
                    <input type="number" class="form-control" id="ragMinSnippetTokens" min="50" max="1000"
                        step="50" v-model.number="ragDraft.minSnippetTokens" />
                    <div class="form-text">Minimum tokens per snippet.</div>
                </div>

                <div v-if="hasEmbeddings" class="col-12">
                    <fieldset>
                        <legend class="form-label">Embedded Sources to Include</legend>
                        <div class="border rounded p-2 embedding-sources-list">
                            <div v-for="src in ragSources" :key="src"
                                class="form-check ps-0 d-flex align-items-center justify-content-between">
                                <span class="d-flex align-items-center gap-2">
                                    <input class="form-check-input mt-0 ms-0" type="checkbox" :id="'src-' + src"
                                        :checked="enabledSources.includes(src)"
                                        @change="toggleSource(src)" />
                                    <label class="form-check-label" :for="'src-' + src">{{ src }}</label>
                                    <small v-if="outdatedSources.includes(src)" class="text-warning">needs re-indexing</small>
                                </span>
                                <button type="button" class="btn btn-sm btn-link text-danger p-0 px-1"
                                    :disabled="ragBusy" :aria-label="`Remove embeddings for ${src}`"
                                    v-bs-tooltip="'Remove embeddings for this file'"
                                    @click="onRemoveSource(src)">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </div>
                        </div>
                    </fieldset>
                    <div class="d-flex align-items-center justify-content-between gap-2 mt-2">
                        <div class="form-text mt-0">
                            Using {{ searchableSources.length }} of {{ ragSources.length }} embedded files.
                        </div>
                        <button type="button" class="btn btn-sm btn-danger text-nowrap" :disabled="ragBusy"
                            @click="onDeleteAllEmbeddings">
                            Delete all embeddings
                        </button>
                    </div>
                </div>
                <p v-else class="col-12 form-text mb-0">
                    No embedded documents yet. Use "Add files for embeddings" to index one.
                </p>
            </div>
            <template #footer>
                <button type="button" class="btn btn-outline-secondary" @click="showRagSettings = false">
                    Cancel
                </button>
                <button type="submit" class="btn btn-primary">Apply</button>
            </template>
        </BaseModal>

        <DroppedFiles v-if="droppedFiles.length" :files="droppedFiles" @close="droppedFiles = []"
            @context="onUseDropped(addContextFile, $event)" @embed="onUseDropped(embedFiles, $event)" />

        <ConfirmModal />

        <Teleport to="body">
        <div class="toast-container app-toasts position-fixed top-0 end-0 p-3">
            <div v-for="t in toasts" :key="t.id"
                :class="['toast', 'align-items-center', 'show', 'text-bg-' + t.type]"
                role="alert" aria-live="assertive" aria-atomic="true">
                <div class="d-flex">
                    <div class="toast-body">{{ t.message }}</div>
                    <button type="button" class="btn-close btn-close-white me-2 m-auto"
                        aria-label="Close" @click="dismissToast(t.id)"></button>
                </div>
            </div>
        </div>
        </Teleport>
</template>

<script setup>
import { ref, shallowRef, reactive, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { finalizeMarkdown, escapeHtml } from '@/utils/markdown.js'
import { highlightElement } from '@/utils/prism.js'
import { renderStreamingMarkdown, resetStreamingRender } from '@/utils/streamingMarkdown.js'
import { messageCopyText, writeClipboard, writeTable } from '@/utils/clipboard.js'
import { combineStats, createImageStats, statsRows } from '@/utils/responseStats.js'
import { base64ToBlob, toFileName, clickDownloadLink, IMAGE_FORMAT, IMAGE_MIME } from '@/utils/image.js'
import { conversationToMarkdown } from '@/utils/exportMarkdown.js'
import {
    estimateImageTokens,
    LOCAL_IMAGE_BYTES,
    OPENAI_IMAGE_BYTES,
    withImageData,
} from '@/utils/attachedImages.js'
import { nextNodeId } from '@/utils/messageTree.js'
import { continuePrompt, joinAnswer } from '@/utils/continueAnswer.js'

import { thinkingLabel, useModels } from '@/composables/useModels.js'
import { useChatStream } from '@/composables/useChatStream.js'
import {
    createWebTools,
    MIN_WEB_SEARCH_TOKENS,
    usedSources,
    WEB_SEARCH_OVERHEAD,
} from '@/composables/useWebSearch.js'
import { useConversations, watchOtherTabs } from '@/composables/useConversations.js'
import { DEFAULT_PERSONA_ID, usePersonas } from '@/composables/usePersonas.js'
import { useMessageTree } from '@/composables/useMessageTree.js'
import { deleteChatFile, deleteImagesForMessages, getChatFile, putChatFile } from '@/utils/db.js'
import { MAX_CHUNK_TOKENS, useRag } from '@/composables/useRag.js'
import { canEmbed, getEmbedder } from '@/utils/embedders.js'
import { useToasts } from '@/composables/useToasts.js'
import { useConfirm } from '@/composables/useConfirm.js'
import { useDraftImages } from '@/composables/useDraftImages.js'
import {
    useImageSettings,
    IMAGE_SIZES,
    IMAGE_QUALITIES,
} from '@/composables/useImageSettings.js'
import { extractTextFromFile, isSupportedDocument, getBaseName, DOC_ACCEPT } from '@/utils/documents.js'
import { selectHistoryForRequest, getDocumentRoom, getRetrievalRoom, MIN_RETRIEVAL_TOKENS, estimateTokens, sliceByTokenEstimate, estimateContextUsage, nextHistoryRatio } from '@/composables/useTokens.js'
import { vBsTooltip } from '@/directives/vBsTooltip.js'
import BaseModal from '@/components/BaseModal.vue'
import ProviderIcon from '@/components/ProviderIcon.vue'
import ConnectionSettings from '@/components/ConnectionSettings.vue'
import ChatList from '@/components/ChatList.vue'
import PersonaSettings from '@/components/PersonaSettings.vue'
import BackupSettings from '@/components/BackupSettings.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import SurfacePopover from '@/components/SurfacePopover.vue'
import StreamingBorder from '@/components/StreamingBorder.vue'
import DraftImages from '@/components/DraftImages.vue'
import DroppedFiles from '@/components/DroppedFiles.vue'
import QuestionImages from '@/components/QuestionImages.vue'

// --- State ---
const input = ref('')

// Conversations are trees, not lists. The tree holds every branch; what the
// transcript renders is the selected path through it -- root to head -- and
// that same path is what buildApiHistory() turns back into request context, so
// the model only ever sees the arm the user is actually looking at.
const {
    path: selectedPath,
    headId,
    getHeldIds,
    appendNode,
    getNode,
    findAncestor,
    branchIndex,
    branchCount,
    selectBranch,
    subtreeOf,
    deleteSubtree,
    serializeTree,
    hydrateTree,
    resetTree,
} = useMessageTree()

const messages = selectedPath

const status = ref('Ready')
const promptInput = ref(null)
const chatContainer = ref(null)
const isSending = ref(false)
// The image an edit prompt applies to, or null when the composer generates.
const editingImage = ref(null)
// The app's own server. A question that fails says so itself.
const serverIsMissing = ref(false)

const {
    registry,
    loaded: modelsLoaded,
    currentModelKey,
    activeModel,
    activeReasoning,
    reasoningOptions,
    supportsReasoning,
    loadModels,
    setModel,
    setReasoning,
    reasoningLabel,
    providers,
    provider,
    pendingProvider,
    choices,
    discovering,
    discoveryError,
    ollamaBudget,
    thinkingOptions,
    activeThinking,
    setThinking,
    inspectModel,
    checkRunning,
    loadModel,
    unloadModel,
    discoverModels,
} = useModels()

const { isStreaming, send: streamSend, stop: stopStream } = useChatStream()

const {
    conversations,
    currentConversationId,
    currentConversation,
    loadConversations,
    refreshConversation,
    saveConversation,
    renameConversation,
    setConversationPersona,
    removeConversation,
    giveConversationId,
    startNewConversation,
    persistImage,
    getImageBlob,
    createImageUrl,
    getImageObjectUrl,
    releaseAllObjectUrls,
    maybeGenerateTitle,
} = useConversations()

const {
    settings: ragSettings,
    sources: ragSources,
    enabledSources,
    docContext,
    docName,
    busy: ragBusy,
    progress: ragProgress,
    lastResolvedRagTokens,
    hasEmbeddings,
    outdatedSources,
    searchableSources,
    canSearchDocuments,
    init: initRag,
    updateSettings: updateRagSettings,
    toggleSource,
    embedText,
    reindexOutdated,
    removeSource,
    clearEmbeddings,
    setDocContext,
    clearDocContext,
    safeRetrieve,
    searchDocuments,
} = useRag()

const { personas, activePersona, choosePersona, showPersona } = usePersonas()

// The server puts its rules and the persona in front, so their cost is spent on every
// request.
const systemPromptTokens = computed(
    () => registry.appRulesTokens + estimateTokens(activePersona.value.prompt),
)

const { toasts, showToast, dismissToast } = useToasts()
const { confirm } = useConfirm()
const { imageSettings, setImageSettings } = useImageSettings()
const { draftImages, isPreparing: isPreparingImages, addImages, removeImage, takeImages } = useDraftImages()
const imageSizes = IMAGE_SIZES
const imageQualities = IMAGE_QUALITIES

// A usage estimate walks the whole history, so it is far too heavy to run per
// keystroke. The trailing delay does the work; the ceiling keeps the counter
// moving during sustained typing instead of freezing until the typist pauses.
const CONTEXT_DEBOUNCE_MS = 120
const CONTEXT_MAX_WAIT_MS = 500

// How long a copy button shows its confirmation tick before reverting.
const COPY_FEEDBACK_MS = 1600

const debouncedDraft = ref('')
const showContextDetail = ref(false)

// Which response bubble has its stats popover open, if any. Declared here
// rather than beside the stats helpers because the watch below reads it
// during setup.
const openStatsFor = ref(null)

let contextTimer = null
let contextDeadline = 0

const scheduleContextUpdate = () => {
    const now = Date.now()

    if (contextTimer === null) {
        contextDeadline = now + CONTEXT_MAX_WAIT_MS
    } else {
        clearTimeout(contextTimer)
    }

    const delay = Math.max(0, Math.min(CONTEXT_DEBOUNCE_MS, contextDeadline - now))

    contextTimer = setTimeout(() => {
        contextTimer = null
        // Reads the live value when it fires, so a stale keystroke never
        // paints an out-of-date number.
        debouncedDraft.value = input.value
    }, delay)
}

const showRagSettings = ref(false)
const ragDraft = reactive({ ...ragSettings })
const questionImageInput = ref(null)

// Kept apart from the chat model on purpose: following it would leave the files out of
// searches with every change of provider, and send them to OpenAI unasked.
const embeddingProviders = computed(() => providers.value.filter((p) => canEmbed(p.id)))
const draftEmbedder = computed(() => getEmbedder(ragDraft.embeddingProvider))
const changesEmbeddingModel = computed(
    () => draftEmbedder.value.model !== getEmbedder(ragSettings.embeddingProvider).model,
)
const contextFileInput = ref(null)
const embedFileInput = ref(null)
const docAccept = DOC_ACCEPT
// One mode at a time: picking image turns web search off and vice versa. null
// means an ordinary chat turn.
const PROMPT_MODES = { IMAGE: 'image', WEB_SEARCH: 'web-search' }
const DEFAULT_PLACEHOLDER = 'Type your message ... (Shift+Enter for new line)'
const SHORT_PLACEHOLDER = 'Type your message ...'
const IMAGE_PLACEHOLDER = 'Describe your image ...'
const IMAGE_EDIT_PLACEHOLDER = 'Describe the change, then press Send'
const ABOUT_IMAGE_PLACEHOLDER = 'Ask something about the image ...'

const activePromptMode = ref(null)

// Answered by a server of the user's own, such as Ollama or Strata.
const isLocal = computed(() => provider.value !== 'openai')
const activeProvider = computed(() => providers.value.find((p) => p.id === provider.value))
const providerLabel = computed(() => activeProvider.value?.label || 'Unavailable profile')

// Images are OpenAI-only, and web search uses a different service for each
// provider, so neither may carry over to the next one.
watch(provider, () => {
    clearPromptMode()
    lastResolvedRagTokens.value = 0
})

const isImageMode = computed(() => activePromptMode.value === PROMPT_MODES.IMAGE)
const isWebSearchMode = computed(() => activePromptMode.value === PROMPT_MODES.WEB_SEARCH)

// Too narrow for the long hint, which is about a keyboard anyway.
const narrowScreen = window.matchMedia('(max-width: 767.98px)')
const isNarrow = ref(narrowScreen.matches)
narrowScreen.addEventListener('change', (event) => { isNarrow.value = event.matches })

const promptPlaceholder = computed(() => {
    if (editingImage.value) return IMAGE_EDIT_PLACEHOLDER
    if (isImageMode.value) return IMAGE_PLACEHOLDER
    if (draftImages.value.length) return ABOUT_IMAGE_PLACEHOLDER
    return isNarrow.value ? SHORT_PLACEHOLDER : DEFAULT_PLACEHOLDER
})

// A picture is made from words alone, so images for a question cannot go along.
const dropDraftImages = () => {
    if (!draftImages.value.length) return
    for (const { id } of draftImages.value) removeImage(id)
    showToast('The images for your question were removed.', { type: 'info' })
}

watch(isImageMode, (isOn) => { if (isOn) dropDraftImages() })

const togglePromptMode = (mode) => {
    activePromptMode.value = activePromptMode.value === mode ? null : mode
    nextTick(() => promptInput.value?.focus())
}

const clearPromptMode = () => {
    activePromptMode.value = null
    editingImage.value = null
    nextTick(() => promptInput.value?.focus())
}

// Beside the chat on a wide screen, where it stays as it was left. On a narrow one it
// covers the chat, so there it starts closed and closes again after a choice.
const SIDEBAR_STORAGE_KEY = 'chatApp.sidebarOpen'
const wideScreen = window.matchMedia('(min-width: 992px)')

const wasSidebarOpen = () => {
    try {
        return wideScreen.matches && localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true'
    } catch {
        return false
    }
}

const sidebarOpen = ref(wasSidebarOpen())
wideScreen.addEventListener('change', () => { sidebarOpen.value = wasSidebarOpen() })

const toggleSidebar = () => {
    sidebarOpen.value = !sidebarOpen.value
    if (!wideScreen.matches) return

    try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarOpen.value))
    } catch (err) {
        console.warn('Could not remember the sidebar:', err)
    }
}

const uncoverChat = () => {
    if (!wideScreen.matches) sidebarOpen.value = false
}

// --- Searching the chats ---

const chatList = ref(null)
const searchInput = ref(null)
const chatSearch = ref('')
// What the list shows, a moment behind the typing.
const searchedFor = ref('')
const SEARCH_DELAY_MS = 150
let searchTimer = null

watch(chatSearch, (text) => {
    clearTimeout(searchTimer)
    // Back to the whole list at once.
    if (!text.trim()) searchedFor.value = ''
    else searchTimer = setTimeout(() => { searchedFor.value = text }, SEARCH_DELAY_MS)
})

const focusSearch = async () => {
    if (!sidebarOpen.value) toggleSidebar()
    await nextTick()
    searchInput.value?.select()
}

const onSearchEnter = async () => {
    clearTimeout(searchTimer)
    searchedFor.value = chatSearch.value
    await nextTick()
    chatList.value?.openFirst()
}

const onShortcut = (event) => {
    if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return
    if (event.shiftKey || event.altKey) return
    // The browser would go to its address bar.
    event.preventDefault()
    if (!document.querySelector('.modal.show')) focusSearch()
}

const editingMessageId = ref(null)
const editDraft = ref('')

const showRenameModal = ref(false)
const renameDraft = ref('')
const renameTargetId = ref(null)

// Calibration for the token estimator, keyed by model id. The estimator counts
// words; how many tokens a word really costs varies by model and by content,
// so each completed response corrects the factor from its actual first-round
// input usage. Only the first round is usable -- later rounds in a tool loop
// carry context this never sized.
const estimatorRatio = reactive({})

const getEstimatorRatio = () => estimatorRatio[activeModel.value?.id] || 1

const vCodeEnhance = {
    mounted(el) { enhanceBlocks(el) },
    updated(el) { enhanceBlocks(el) },
}

// The streaming renderer owns its element's children, so this element carries
// no v-html and no template children -- Vue only ever hands it the raw text.
// Throttled to ~5fps: a skipped final tick is harmless because finishing the
// response swaps in the v-html branch, which does one exact full parse.
const STREAM_RENDER_INTERVAL_MS = 200
const lastStreamRender = new WeakMap()

const paintStream = (el, text, { force = false } = {}) => {
    const now = Date.now()

    if (!force && now - (lastStreamRender.get(el) || 0) < STREAM_RENDER_INTERVAL_MS) return

    lastStreamRender.set(el, now)
    enhanceBlocks(el, renderStreamingMarkdown(el, text ?? ''))
}

const vStreamMarkdown = {
    mounted(el, binding) { paintStream(el, binding.value, { force: true }) },
    updated(el, binding) { paintStream(el, binding.value) },
    unmounted(el) {
        resetStreamingRender(el)
        lastStreamRender.delete(el)
    },
}

// --- Computed ---
// A turn is sending from the moment it starts until it is saved; streaming is
// the stretch in the middle that can be stopped. Anything that would change the
// tree under a turn in progress has to wait for the whole of it.
const busy = computed(() => isSending.value || isStreaming.value)

// Stops what is not a stream but can take minutes as well: what a turn does first, such
// as loading the model and searching the documents, and a request for an image.
const longTask = shallowRef(null)
const canStop = computed(() => isStreaming.value || !!longTask.value)

const refuseWhileBusy = () => {
    if (!busy.value) return false

    showToast('Already working. Please wait for the current request.', { type: 'warning' })
    return true
}

const canStartTurn = () => {
    if (refuseWhileBusy()) return false
    if (modelsLoaded.value) return true

    showToast('The model list has not loaded. Check the server and reload.', { type: 'warning' })
    return false
}

// A single file inlined as background context for every turn. Distinct from
// embeddings: no retrieval, the text is sent each time, so it is cut to what the
// chosen model has room for. OpenAI bills it with every message, so there the
// limit stays the same however large the context.
const MAX_OPENAI_DOC_CHARS = 200000

const sentDocument = computed(() => {
    const text = docContext.value
    if (!isLocal.value) return text.slice(0, MAX_OPENAI_DOC_CHARS)

    return sliceByTokenEstimate(
        text,
        getDocumentRoom({
            contextWindow: activeModel.value?.contextWindow ?? 0,
            reservedOutput: activeModel.value?.defaultMax ?? 0,
            systemPromptTokens: systemPromptTokens.value,
            ratio: getEstimatorRatio(),
        }),
    )
})

const documentTokens = computed(() => estimateTokens(sentDocument.value))
const documentIsCut = computed(() => sentDocument.value.length < docContext.value.length)

// A title is a request of its own, and a local server may have to drop what it has
// read of a large file to answer it. Strata, as it comes, kept 62,000 tokens and
// lost 197,000. The chat keeps its provisional title until the file is removed.
const LARGE_DOCUMENT_TOKENS = 50000
const titleWouldCostTheFile = computed(
    () => isLocal.value && documentTokens.value > LARGE_DOCUMENT_TOKENS,
)

// Without a title, two chats about the same file read alike in the sidebar.
// Not marked as generated, so a real title replaces it once the file is gone.
const nameChatAfterFile = async () => {
    const conv = currentConversation.value
    const name = docName.value
    if (!conv || conv.titleGenerated || !name || conv.title.startsWith(`${name}: `)) return
    await renameConversation(conv.id, `${name}: ${conv.title}`)
}

// How much of the file goes along. Empty when all of it does, and when the
// context is not known yet, as the cut is made again once it is.
const documentShare = computed(() => {
    if (!documentIsCut.value || contextIsGuess.value) return ''
    if (!sentDocument.value) return 'no room for it'

    const percent = Math.floor((sentDocument.value.length / docContext.value.length) * 100)
    return `first ${Math.max(1, percent)}%`
})

const contextUsage = computed(() =>
    estimateContextUsage({
        history: buildApiHistory(),
        draftPrompt: debouncedDraft.value,
        draftImageTokens: estimateImageTokens(draftImages.value),
        docTokens: documentTokens.value,
        ragTokens: lastResolvedRagTokens.value,
        contextWindow: activeModel.value?.contextWindow ?? 128000,
        reservedOutput: activeModel.value?.defaultMax ?? 0,
        historyTokenCap: registry.historyTokenCap,
        systemPromptTokens: systemPromptTokens.value,
        ratio: getEstimatorRatio(),
    }),
)

// Compact so the widget stays narrow: 128000 reads as 128k and 1050000 as 1.05M.
const formatCompactTokens = (num) => {
    if (!Number.isFinite(num)) return '0'
    if (num >= 1000000) return `${Number((num / 1000000).toFixed(2))}M`
    if (num >= 1000) return `${Number((num / 1000).toFixed(1))}k`
    return String(num)
}

// --- Model menu ---
const isActiveChoice = (m) =>
    pendingProvider.value === provider.value && m.key === currentModelKey.value

const loadedLabel = (m) =>
    m.runtimeContext ? `Loaded · ${m.runtimeContext.toLocaleString()} context` : 'Loaded'

// Of the provider the menu is showing, which need not be the one in use.
const canUnload = computed(
    () => !!providers.value.find((p) => p.id === pendingProvider.value)?.canUnload,
)
const ejecting = ref(false)

const ejectModel = async ({ key, label }) => {
    ejecting.value = true

    try {
        const gone = await unloadModel(pendingProvider.value, key)
        showToast(
            gone
                ? `${label} ejected. It loads again when you use it.`
                : `${label} is still in use. Ollama ejects it when it has finished.`,
            { type: gone ? 'success' : 'info' },
        )
    } catch (err) {
        showToast(err.message, { type: 'error' })
    } finally {
        ejecting.value = false
    }
}

const reasoningStat = computed(() => {
    if (!isLocal.value) return activeReasoning.value ? reasoningLabel(activeReasoning.value) : '--'
    if (thinkingOptions.value?.length === 0) return 'None'

    return activeThinking.value === null ? 'Default' : thinkingLabel(activeThinking.value)
})

// Names what the default amounts to when the server says so.
const defaultThinkingLabel = computed(() => {
    const value = activeModel.value?.details?.thinkingDefault
    return value == null ? 'Default' : `Default (${thinkingLabel(value).toLowerCase()})`
})

// Which settings a model takes is only known once it has been inspected. That
// asks the server, so it waits for a click like every other request to one.
const checkingThinking = ref(false)

const checkThinking = async () => {
    checkingThinking.value = true

    try {
        await inspectModel(provider.value, currentModelKey.value)
    } catch (err) {
        const hint = err.needsLoading ? ' Ask it something, or load it in Connections.' : ''
        showToast(err.message + hint, { type: hint ? 'warning' : 'error' })
    } finally {
        checkingThinking.value = false
    }
}

// Subtitle under the model name. Models without a reasoning parameter show
// their context window instead, so the line is never blank.
const modelMetaLine = computed(() => {
    if (isLocal.value) return providerLabel.value
    if (!activeModel.value) return ''

    return activeReasoning.value
        ? `Reasoning: ${reasoningLabel(activeReasoning.value)}`
        : `Context: ${formatCompactTokens(activeModel.value.contextWindow || 0)}`
})

// The fallback is only for planning. Shown as a number, it would pass for the
// model's own context.
const contextIsGuess = computed(() => !!activeModel.value?.contextIsGuess)
const contextLabel = computed(() =>
    contextIsGuess.value ? '?' : formatCompactTokens(activeModel.value?.contextWindow || 0),
)

const contextLevel = computed(() => {
    if (contextIsGuess.value) return ''
    const pct = contextUsage.value.percent
    return pct >= 90 ? 'danger' : pct >= 70 ? 'warning' : ''
})

// --- Utilities ---

// Made once: every message shows its time, and all of them are drawn again for each
// piece of an answer. Making a formatter takes far longer than using one.
const timeFormat = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', hour12: true })
const dayFormat = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
const fullFormat = new Intl.DateTimeFormat([], { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })

function timestamp(ts) {
    const date = new Date(ts)
    const isToday = date.toDateString() === new Date().toDateString()
    return (isToday ? timeFormat : dayFormat).format(date)
}
function longTimestamp(ts) {
    return fullFormat.format(new Date(ts))
}

// Without messages, the chat shows its opening text.
function clearTranscript() {
    resetTree()
    isFollowing.value = true
}

// --- Lifecycle ---
let stopWatchingTabs = null

onMounted(async () => {
    clearTranscript()
    autoResize()
    document.addEventListener('shown.bs.dropdown', onModelMenuShown)
    document.addEventListener('keydown', onShortcut)
    stopWatchingTabs = watchOtherTabs(catchUp)

    try {
        await initRag()
    } catch (err) {
        console.warn('Failed to initialise RAG state:', err)
    }

    try {
        await loadConversations()
    } catch (err) {
        console.warn('Failed to load saved conversations:', err)
    }

    try {
        await loadModels()
    } catch (err) {
        // Without the registry there is no model to send to, so surface it
        // rather than failing later inside send().
        status.value = `Could not load models: ${err.message}`
        serverIsMissing.value = true
        showToast(`Could not load models: ${err.message}`, { type: 'error', autohide: false })
    }
})

watch(input, scheduleContextUpdate)

// The popover is a plain element, not a Bootstrap component, so nothing closes
// it on its own. Listening only while it is open avoids a permanent global
// handler; capture phase so it still fires when the click lands on something
// that stops propagation.
const onDocumentClickForPopover = (event) => {
    if (!event.target.closest?.('.context-widget')) {
        showContextDetail.value = false
    }
}

// The selected model can sit below the fold of the bounded list, so the menu
// opens scrolled to it. Bootstrap fires shown.bs.dropdown on the toggle and it
// bubbles, so this is bound once on the document rather than to a button that
// only exists after the registry loads.
const onModelMenuShown = (event) => {
    if (!event.target?.closest?.('.model-control')) return

    requestAnimationFrame(() => {
        document
            .querySelector('.model-options-list .model-option.active')
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
}

// Same idea for the per-response stats popover: it lives inside a bubble, so
// it needs its own dismissal.
const onDocumentClickForStats = (event) => {
    if (!event.target.closest?.('.stats-popover, [data-stats-trigger]')) {
        openStatsFor.value = null
    }
}

watch(openStatsFor, (open) => {
    if (open) {
        document.addEventListener('click', onDocumentClickForStats, true)
    } else {
        document.removeEventListener('click', onDocumentClickForStats, true)
    }
})

watch(showContextDetail, (open) => {
    if (open) {
        document.addEventListener('click', onDocumentClickForPopover, true)
    } else {
        document.removeEventListener('click', onDocumentClickForPopover, true)
    }
})

onBeforeUnmount(() => {
    stopWatchingTabs?.()
    document.removeEventListener('keydown', onShortcut)
    clearTimeout(searchTimer)
    document.removeEventListener('shown.bs.dropdown', onModelMenuShown)
    document.removeEventListener('click', onDocumentClickForPopover, true)
    document.removeEventListener('click', onDocumentClickForStats, true)
    if (contextTimer !== null) clearTimeout(contextTimer)
})

function autoResize() {
    const el = promptInput.value
    if (!el) return
    el.style.height = "auto"
    const minHeight = 40
    const maxHeight = window.innerWidth <= 768 ? 160 : 200
    el.style.height = Math.max(minHeight, Math.min(el.scrollHeight, maxHeight)) + "px"
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden"
}
function onInputKeydown(e) {
    // Enter also confirms an IME composition, which is not a send.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        if (!busy.value && input.value.trim()) send()
    }
}

// Whether the chat stays at its end while it grows. Scrolling up stops that, so that
// an answer can be read while the rest of it arrives.
const isFollowing = ref(true)
const NEAR_END_PX = 40
let lastScrollTop = 0

function onChatScroll() {
    const { scrollTop, scrollHeight, clientHeight } = chatContainer.value
    const distance = scrollHeight - clientHeight - scrollTop

    // At the end first: a chat that gets shorter moves up as well. Any move up counts,
    // however small, or a slow one would be pulled back each time.
    if (distance <= 2) isFollowing.value = true
    else if (scrollTop < lastScrollTop) isFollowing.value = false
    else if (distance < NEAR_END_PX) isFollowing.value = true

    lastScrollTop = scrollTop
}

function stayAtEnd() {
    const el = chatContainer.value
    if (!el || !isFollowing.value) return

    el.scrollTop = el.scrollHeight
    lastScrollTop = el.scrollTop
}

// After the chat has grown by itself.
function keepUp() {
    nextTick(stayAtEnd)
    setTimeout(stayAtEnd, 100)
}

// After something the user did that belongs at the end, wherever they were.
function scrollToBottom() {
    isFollowing.value = true
    keepUp()
}

// ----------- Image generation -----------
// The server returns base64, never a hosted url. Decode to a Blob up front:
// it is what gets stored, rendered and re-edited, and it is ~33% smaller than
// the base64 it arrived as.
async function readImageResponse(response, startTime) {
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || `HTTP ${response.status}`)
    }

    const data = await response.json()
    if (!data.b64_json) throw new Error('No image returned.')

    return {
        blob: base64ToBlob(data.b64_json, IMAGE_MIME),
        stats: createImageStats(data, startTime),
    }
}

async function generateImage(prompt, signal) {
    const startTime = Date.now()
    const response = await fetch('/api/image/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            prompt,
            size: imageSettings.size,
            quality: imageSettings.quality,
        }),
        signal,
    })

    return readImageResponse(response, startTime)
}

// ----------- Image edits -----------

// Takes the Blob we already hold; there is no remote url to fetch. The
// whole frame is reworked, which is exactly what "iterate on this image" means.
async function generateImageEdit(sourceBlob, prompt, signal) {
    const startTime = Date.now()
    const formData = new FormData()
    formData.append('image', sourceBlob, 'image.png')
    formData.append('prompt', prompt)
    formData.append('size', imageSettings.size)
    formData.append('quality', imageSettings.quality)

    const response = await fetch('/api/image/edit-image', {
        method: 'POST',
        body: formData,
        signal,
    })

    return readImageResponse(response, startTime)
}

// Every rendered image is a same-origin blob: url backed by the image store,
// so the anchor consumes it directly -- no fetch, no CORS, and nothing to
// revoke afterwards (the url is still the <img> src).
function downloadImage(url, altText) {
    if (!url) return

    try {
        clickDownloadLink(url, toFileName(altText, IMAGE_FORMAT, 'image'))
    } catch (err) {
        console.warn('[Download] Failed:', err)
        showToast('Unable to download image in this environment. Right-click it instead.', {
            type: 'warning',
        })
    }
}

// --- Image Modal handlers ---

// A pending image bubble, carrying everything needed to run the same request
// again. Without that record, Regenerate has no way to tell a generation from
// an edit and falls through to a chat turn, answering a picture with
// prose. `parentId` forks a new attempt beside an existing one.
const appendImagePlaceholder = ({ label, prompt, op, instruction, sourceId, parentId }) =>
    appendNode(
        {
            content: label,
            html: '',
            role: 'bot',
            timestamp: Date.now(),
            isImage: true,
            pending: true,
            imageUrl: null,
            imagePrompt: prompt,
            imageOp: op,
            imageInstruction: instruction || null,
            imageSourceId: sourceId || null,
        },
        parentId,
    )

// Fills a pending bubble with the bytes that came back, stores them and saves.
// Shared by generation, editing and regeneration, which differ only in which
// endpoint produced the blob.
const settleImageMessage = async (botMsg, { blob, stats }, prompt) => {
    const imageId = Date.now().toString(36)

    // Rendered from the bytes we already hold, so the image appears whether or
    // not it can be persisted.
    botMsg.pending = false
    botMsg.content = ''
    botMsg.html = ''
    botMsg.imageUrl = createImageUrl(imageId, blob)
    botMsg.imageId = imageId
    botMsg.imageInfo = { id: imageId, blob, prompt }
    botMsg.stats = stats

    status.value = 'Image generated'

    // Ahead of the conversation, as other tabs look for the image once that is saved.
    // It is cleaned up with its chat, which got its id when the request was sent.
    try {
        await persistImage({ id: imageId, messageId: botMsg.id, blob, prompt })
    } catch (err) {
        console.warn('Failed to persist image:', err)
    }

    await persistCurrentConversation()
}

const failImageMessage = async (botMsg, error, isStopped) => {
    botMsg.pending = false
    botMsg.content = ''

    if (isStopped) {
        // Saved like an error, or the bubble would be empty after a reload.
        botMsg.errorText = 'Stopped before the image was ready.'
        botMsg.html = renderAnswerHtml('', botMsg.errorText)
        status.value = 'Stopped'
    } else {
        reportFailure(botMsg, error)
    }

    await persistCurrentConversation()
}

// `request` gets a signal that stops it and resolves with the image. `prompt` is what
// the image is saved under.
async function runImageRequest(botMsg, prompt, request) {
    const { signal } = (longTask.value = new AbortController())
    scrollToBottom()
    isSending.value = true
    persistCurrentConversation({ underway: true })

    try {
        const image = await request(signal)
        // From here on there is nothing to stop.
        longTask.value = null
        await settleImageMessage(botMsg, image, prompt)
    } catch (error) {
        await failImageMessage(botMsg, error, signal.aborted)
    } finally {
        longTask.value = null
        isSending.value = false
    }
}

function runImageGeneration(botMsg, prompt) {
    status.value = 'Requesting image...'
    return runImageRequest(botMsg, prompt, (signal) => generateImage(prompt, signal))
}

// `parentId` places a rewritten prompt beside the original; without it the
// prompt follows the last message. The same goes for requestImageEdit.
function requestImage(prompt, parentId) {
    appendNode(
        {
            content: prompt,
            html: '',
            role: 'user',
            timestamp: Date.now(),
        },
        parentId,
    )

    const botMsg = appendImagePlaceholder({
        label: 'Generating image...',
        prompt,
        op: 'generate',
    })

    return runImageGeneration(botMsg, prompt)
}

// An image request has no tokens to stream, so `streaming` is never set on its
// placeholder. This stands in for it: the bubble shows the waiting dots and,
// like a streaming text bubble, no action row until there is something to act
// on. An error sets msg.html, which ends the wait as much as an image does.
const isImagePending = (msg) => !!msg.isImage && !msg.imageUrl && !msg.html

// Editing is an ordinary prompt: the button only says which image it applies
// to, then the textarea is used exactly as it is for anything else.
function beginImageEdit(imageInfo) {
    if (!imageInfo) return

    if (isLocal.value) {
        showToast('Select OpenAI to edit images.', { type: 'warning' })
        return
    }

    editingImage.value = imageInfo
    activePromptMode.value = PROMPT_MODES.IMAGE
    nextTick(() => promptInput.value?.focus())
}

function clearImageEdit() {
    editingImage.value = null
    nextTick(() => promptInput.value?.focus())
}

function runImageEdit(botMsg, instruction, prompt, source) {
    status.value = 'Editing image...'
    return runImageRequest(botMsg, prompt, async (signal) => {
        const sourceBlob = source?.blob || (source?.id ? await getImageBlob(source.id) : null)
        if (!sourceBlob) throw new Error('No source image to edit.')

        // Only the instruction is sent: the model already has the picture, and
        // restating the original description pulls it back toward that image.
        return generateImageEdit(sourceBlob, instruction, signal)
    })
}

// In front of the instruction in the transcript, where it would otherwise not say
// that it is about a picture.
const IMAGE_EDIT_LABEL = 'Edit image: '

async function requestImageEdit(instruction, target, parentId) {
    // The stored prompt keeps the subject from the image being edited, so a
    // caption and a download filename still say what the picture is after
    // several passes -- the instruction alone ("make it snow") would not.
    const composedPrompt = target?.prompt
        ? `${target.prompt} - ${instruction}`
        : instruction

    appendNode(
        {
            content: IMAGE_EDIT_LABEL + instruction,
            html: '',
            role: 'user',
            timestamp: Date.now(),
        },
        parentId,
    )

    const botMsg = appendImagePlaceholder({
        label: 'Editing image...',
        prompt: composedPrompt,
        op: 'edit',
        instruction,
        // The bytes are found by id when the edit runs, so a regeneration much
        // later can still reach the picture this was made from.
        sourceId: target?.id,
    })

    try {
        await runImageEdit(botMsg, instruction, composedPrompt, target)
    } finally {
        // Only the pill this edit was sent from. A rewritten prompt has its own
        // target and leaves whatever the user is aiming at.
        if (editingImage.value === target) editingImage.value = null
    }
}

// Regenerating an image repeats the request that produced it -- a generation
// from the same prompt, an edit from the same instruction against the same
// source image -- rather than asking the chat model about it.
//
// An image with no recorded imageOp falls back to a generation from the
// caption, which for an edit is the subject and the instruction run
// together. That still produces a picture.
async function retryImageMessage(botMsg, userMsg) {
    if (isLocal.value) {
        showToast('Select OpenAI to retry images.', { type: 'warning' })
        return
    }

    const isEdit = botMsg.imageOp === 'edit'

    if (isEdit && !botMsg.imageSourceId) {
        showToast('The image this was made from is no longer available.', { type: 'warning' })
        return
    }

    const prompt = botMsg.imagePrompt || userMsg.content

    const fresh = appendImagePlaceholder({
        label: isEdit ? 'Editing image...' : 'Generating image...',
        prompt,
        op: isEdit ? 'edit' : 'generate',
        instruction: botMsg.imageInstruction,
        sourceId: botMsg.imageSourceId,
        // Beside the answer being replaced, so the old picture stays on its own
        // branch exactly as a regenerated text answer does.
        parentId: userMsg.id,
    })

    await nextTick()
    scrollToBottom()

    if (isEdit) {
        await runImageEdit(fresh, botMsg.imageInstruction, prompt, { id: botMsg.imageSourceId })
    } else {
        await runImageGeneration(fresh, prompt)
    }
}

// The picture a prompt was answered with, or null if the answer is text. A failed
// request counts as well: it is still a picture that was asked for.
const imageAnswerTo = (userMsg) => {
    const answer = getNode(getNode(userMsg.id)?.activeChild)
    return answer?.isImage ? answer : null
}

// Runs a rewritten image prompt as what it was: another picture, or another change
// to the same source image. The chat model would answer it with prose.
function resendImagePrompt(prompt, answer, parentId) {
    if (answer.imageOp !== 'edit') return requestImage(prompt, parentId)

    // The caption holds the subject and then the old instruction. Only the subject
    // goes in front of the new one.
    const oldInstruction = ` - ${answer.imageInstruction}`
    const subject = answer.imagePrompt.endsWith(oldInstruction)
        ? answer.imagePrompt.slice(0, -oldInstruction.length)
        : ''

    return requestImageEdit(prompt, { id: answer.imageSourceId, prompt: subject }, parentId)
}

// --- Chat Send ---

// Roles on screen are user/bot; the API speaks user/assistant.
const toApiRole = (role) => (role === 'bot' ? 'assistant' : 'user')

// Everything the API should see, excluding image cards (which have no text
// content) and the placeholder bubble currently being streamed into.
//
// This is the context reconstruction: it reads the selected path, so a turn
// taken on one branch never carries messages from a sibling arm -- the model
// sees exactly the conversation the transcript is showing.
const buildApiHistory = (excludeId = null) =>
    messages.value
        .filter(
            (m) =>
                !m.isImage &&
                m.id !== excludeId &&
                typeof m.content === 'string' &&
                m.content.trim(),
        )
        .map((m) => ({
            role: toApiRole(m.role),
            content: m.content,
            ...(m.images?.length
                ? { images: m.images, imageTokens: estimateImageTokens(m.images) }
                : {}),
        }))

const budgetOptions = () => ({
    contextWindow: activeModel.value?.contextWindow ?? 128000,
    reservedOutput: activeModel.value?.defaultMax ?? 0,
    historyTokenCap: registry.historyTokenCap,
    systemPromptTokens: systemPromptTokens.value,
    // Doc and RAG context are injected fresh each turn and compete with
    // history for the same input budget.
    docTokens: documentTokens.value,
    ragTokens: lastResolvedRagTokens.value,
})

// Saving must never break the turn that triggered it.
//
// The whole tree is written, not just the branch on screen -- an arm the user
// has navigated away from has to still be there next session -- along with the
// head pointer that says which branch to reopen on.
//
// `underway` is for a turn that is not finished: the prompt and what there is of the
// answer are safe if the page is closed.
const persistCurrentConversation = async ({ underway = false } = {}) => {
    const tree = serializeTree()

    // Nothing was ever saved and nothing is left: do not create an empty chat.
    if (!currentConversationId.value && !tree.nodes.length) return

    try {
        const hasMore = await saveConversation(tree, {
            personaId: activePersona.value.id,
            heldIds: getHeldIds(),
            underway,
        })
        if (hasMore) await catchUp(currentConversationId.value)
    } catch (err) {
        console.warn('Failed to save conversation:', err)
    }

    // A file added to a new chat waits for the chat to get its id.
    await storeChatFile()
}

// The finished answer with its failure, if any, beneath it. Whatever text got
// through stays visible: it is also what later turns send back to the model.
const renderAnswerHtml = (content, errorText) => {
    const answer = content ? finalizeMarkdown(content) : ''
    const error = errorText ? `<div class="message-error">${escapeHtml(errorText)}</div>` : ''

    return answer + error
}

// errorText is kept apart from content so it is shown, copied and saved, but
// never sent to the model as something it said.
const reportFailure = (botMsg, error) => {
    const message = error.message || 'An unexpected error occurred'

    botMsg.errorText = `Error: ${message}`
    botMsg.html = renderAnswerHtml(botMsg.content, botMsg.errorText)
    status.value = botMsg.errorText
    showToast(message, { type: 'error' })
}

// Shown under an answer that was asked for with web search on: the model decides
// whether to search, and its answer does not say.
const WEB_SEARCH_NOTES = {
    used: 'Searched the web',
    unused: 'Web search was not used',
    failed: 'Web search failed',
}

const PROVIDER_STAGES = {
    waiting: (server) => `Waiting for ${server} to respond`,
    connected: (server) => `${server} connected · waiting for first token`,
    thinking: (server) => `${server} is thinking`,
    streaming: (server) => `Receiving answer from ${server}`,
}

// How often an answer is saved while it is written.
const SAVE_INTERVAL_MS = 3000

// Runs one assistant turn against an existing placeholder bubble. Shared by
// the normal send path, retry, and edit-and-resend, all of which differ only in
// how the history ahead of the turn was assembled.
//
// `think` overrides the model's thinking setting for this turn only.
//
// With `continues`, what the bubble holds of a cut-off answer, the turn adds to it.
async function runTurn({ prompt, botMsg, think = activeThinking.value ?? undefined, continues = null }) {
    const withOld = (text, isDone) => (continues ? joinAnswer(continues.content, text, { isDone }) : text)
    const withOldStats = (stats) => (continues ? combineStats(continues.stats, stats) : stats)

    isSending.value = true
    persistCurrentConversation({ underway: true })
    let lastSave = Date.now()

    const selection = {
        provider: provider.value,
        modelKey: currentModelKey.value,
        ollamaBudget: ollamaBudget.value,
    }
    const persona = {
        systemPrompt: activePersona.value.prompt,
        sampling: activePersona.value.sampling,
    }
    let useWebSearch = isWebSearchMode.value
    let webSearch = useWebSearch ? 'unused' : null
    let searchable = canSearchDocuments.value
    const sendingStatus = `Sending to ${providerLabel.value}...`
    const serverName = activeProvider.value?.server ?? providerLabel.value
    status.value = sendingStatus

    longTask.value = new AbortController()
    const { signal } = longTask.value

    // Built excluding the placeholder, so an empty assistant turn is never sent.
    const selectHistory = () =>
        selectHistoryForRequest(
            continues
                ? [...buildApiHistory(), { role: 'user', content: continuePrompt(continues.content) }]
                : buildApiHistory(botMsg.id),
            budgetOptions(),
            getEstimatorRatio(),
        )
    let selected = selectHistory()

    // Planned with the fallback, a long chat would lose its history, a file most of
    // its text, and searches would seem not to fit. Anything shorter fits either way.
    if (
        isLocal.value &&
        activeModel.value?.contextIsGuess &&
        (useWebSearch || searchable || selected.dropped || documentIsCut.value)
    ) {
        status.value = 'Loading the model...'
        // A failure is left to the question, which meets the same one and explains it.
        await loadModel(selection.provider, selection.modelKey, signal).catch((err) => {
            if (!signal.aborted) console.warn('Failed to load the model:', err)
        })
        selected = selectHistory()
    }

    const apiInput = await withImageData([...selected.systems, ...selected.convo], {
        readBlob: (image) => image.blob ?? getImageBlob(image.id).catch(() => null),
        maxBytes: isLocal.value ? LOCAL_IMAGE_BYTES : OPENAI_IMAGE_BYTES,
    })

    const modelId = activeModel.value?.id

    // Retrieved with the user's own wording, which is often a poor search
    // query. That is why the model is also given search_documents: it can
    // re-run the search with better phrasing when this comes back thin.
    let ragContext = ''
    const turnCitations = [...(continues?.citations ?? [])]

    // Only a local model's context is small enough for search results to crowd
    // out the rest. Half is kept back for searches the model runs itself.
    let retrievalRoom = isLocal.value
        ? getRetrievalRoom({
              ...budgetOptions(),
              historyTokens: selected.tokens,
              ratio: getEstimatorRatio(),
          })
        : Infinity

    const noRoom = activeModel.value?.contextIsGuess
        ? 'the size of the context is not known. Set a custom token budget in Connections.'
        : 'no room left in the context. Raise it in Connections or start a new chat.'

    if (docContext.value && !sentDocument.value && !signal.aborted) {
        showToast(`Answering without ${docName.value}: ${noRoom}`, { type: 'warning' })
    }

    if (useWebSearch && isLocal.value && !signal.aborted) {
        retrievalRoom -= WEB_SEARCH_OVERHEAD

        if (retrievalRoom < MIN_WEB_SEARCH_TOKENS) {
            useWebSearch = false
            showToast(`Answering without web search: ${noRoom}`, { type: 'warning' })
        }
    }

    if (searchable && !signal.aborted && retrievalRoom / 2 < MIN_RETRIEVAL_TOKENS) {
        searchable = false
        showToast(`Answering without your documents: ${noRoom}`, { type: 'warning' })
    }

    if (searchable && !signal.aborted) {
        status.value = 'Searching documents...'
        const retrieved = await safeRetrieve(prompt, {
            budgetTokens: Math.min(ragSettings.budgetTokens, retrievalRoom / 2),
            known: turnCitations,
            signal,
        })

        if (retrieved.error) {
            // The model's own searches would fail the same way.
            searchable = false
            showToast(`Answering without your documents: ${retrieved.error}`, { type: 'warning' })
        }

        ragContext = retrieved.context
        turnCitations.push(
            ...retrieved.citations.filter((c) => !turnCitations.some((known) => known.idx === c.idx)),
        )
        retrievalRoom -= retrieved.tokens || 0
    } else {
        // No retrieval this turn, so nothing stale should be left behind for
        // the context widget to report either.
        lastResolvedRagTokens.value = 0
    }

    const showStatus = (text) => {
        status.value = text
    }

    // Only what this turn offers the model. Each resolves with the result to send
    // back and the room it takes up.
    const tools = {}

    if (searchable) {
        tools.search_documents = async (args, { maxTokens, signal }) => {
            showStatus('Searching documents...')
            const result = await searchDocuments(args, {
                known: turnCitations,
                maxTokens,
                signal,
            })

            const isNew = (c) => !turnCitations.some((known) => known.idx === c.idx)
            turnCitations.push(...(result.snippets || []).filter(isNew))

            return { result, tokens: estimateTokens(result.context) }
        }
    }

    if (useWebSearch && isLocal.value) {
        const web = createWebTools({
            citations: turnCitations,
            userText: apiInput
                .filter((m) => m.role === 'user')
                .map((m) => m.content)
                .join('\n'),
            onStatus: showStatus,
            onSearchFailed: (reason) => {
                if (webSearch === 'unused') webSearch = 'failed'
                showToast(`Web search failed: ${reason}`, { type: 'warning' })
            },
        })
        const noteUse = (tool) => async (...args) => {
            const outcome = await tool(...args)
            if (outcome.result.ok) webSearch = 'used'
            return outcome
        }
        tools.web_search = noteUse(web.search)
        tools.read_web_page = noteUse(web.readPage)
    }

    longTask.value = null

    try {
        status.value = sendingStatus

        const result = await streamSend({
            input: apiInput,
            ...selection,
            ...persona,
            think,
            reasoning: activeReasoning.value,
            useWebSearch,
            docContext: sentDocument.value,
            docName: docName.value,
            ragContext,
            documentSources: searchable ? searchableSources.value : [],
            embeddingProvider: ragSettings.embeddingProvider,
            // Only offered when there is something to search; advertising it
            // over an empty index just invites a wasted round trip.
            enableDocumentSearch: searchable,
            onProviderStatus: (stage) => {
                status.value = PROVIDER_STAGES[stage]?.(serverName) ?? sendingStatus
            },
            signal,
            // A local model gets its thinking and calls back with the results, so
            // they take up room as well.
            onToolRound: ({ thinking = '', content, tool_calls: calls }) => {
                retrievalRoom -= estimateTokens(`${thinking} ${content} ${JSON.stringify(calls)}`)
                return retrievalRoom >= MIN_RETRIEVAL_TOKENS
            },
            onToolCall: async (name, args, signal) => {
                if (!Object.hasOwn(tools, name)) {
                    return { ok: false, error: `Unknown tool: ${name}` }
                }

                if (retrievalRoom < MIN_RETRIEVAL_TOKENS) {
                    return {
                        ok: false,
                        error: 'No room is left for more search results. Answer from what you already have.',
                    }
                }

                const { result, tokens } = await tools[name](args, {
                    maxTokens: retrievalRoom,
                    signal,
                })
                retrievalRoom -= tokens

                return result
            },
            onDelta: (text) => {
                // Only the raw text is set; the directive renders it
                // incrementally. Assigning html here would re-parse the whole
                // answer on every delta.
                botMsg.content = withOld(text, false)
                // OpenAI does not report its stages, as a local server does.
                status.value = PROVIDER_STAGES.streaming(serverName)
                keepUp()

                if (Date.now() - lastSave >= SAVE_INTERVAL_MS) {
                    lastSave = Date.now()
                    persistCurrentConversation({ underway: true })
                }
            },
        })

        // A stop leaves whatever streamed on screen rather than discarding it.
        botMsg.content = withOld(result.text, true)
        // One exact parse of the finished text, with the nested-fence repair
        // that streaming has to skip (a half-arrived block has no closing
        // fence yet). This corrects anything the incremental pass approximated.
        botMsg.html = botMsg.content
            ? finalizeMarkdown(botMsg.content)
            : '<em style="color: var(--text-muted)">No response.</em>'
        botMsg.streaming = false

        // OpenAI searches by itself and only reports it.
        if (result.webSearches) webSearch = 'used'
        // An answer that was stopped might still have got to it.
        botMsg.webSearch = result.aborted && webSearch === 'unused' ? null : webSearch
        if (continues?.webSearch && webSearch !== 'used') botMsg.webSearch = continues.webSearch
        botMsg.stats = withOldStats(result.stats.rounds ? result.stats : null)
        botMsg.timestamp = Date.now()
        botMsg.citations = turnCitations.length ? usedSources(turnCitations, botMsg.content) : null

        // Injected documents and web results are billed as input but are not part
        // of selected.tokens, and what an image costs is only a guess. Don't attribute their cost to ordinary messages
        // when calibrating the history meter.
        const hasExtraInput =
            docContext.value || searchable || useWebSearch || apiInput.some((m) => m.images)

        if (modelId && !hasExtraInput && !result.aborted) {
            estimatorRatio[modelId] = nextHistoryRatio(
                estimatorRatio[modelId] || 1,
                selected.tokens,
                result.stats.firstRoundInput,
                systemPromptTokens.value,
            )
        }

        await persistCurrentConversation()

        // The model is loaded now, so its real context can be read.
        if (isLocal.value) checkRunning(selection.provider)

        // Fire-and-forget: the title is cosmetic and its model call should not
        // hold up the next message.
        if (!result.aborted && result.text) {
            const titling = titleWouldCostTheFile.value
                ? nameChatAfterFile()
                : maybeGenerateTitle(currentConversationId.value, selection)
            titling.catch((err) => console.warn('Title generation failed:', err))
        }

        if (result.aborted) status.value = 'Stopped'
        else if (result.stats.truncated) status.value = 'Stopped at length limit'
        else if (result.stats.unfinished) status.value = 'Stopped at search limit'
        else status.value = 'Response completed'
    } catch (e) {
        reportFailure(botMsg, e)
        botMsg.retryWithoutThinking = e.retryWithoutThinking === true
        botMsg.failedModel = modelId
        botMsg.webSearch = webSearch === 'unused' ? null : webSearch
        // Thinking that used up the whole limit still took time and tokens.
        botMsg.stats = withOldStats(e.stats || null)
        botMsg.streaming = false

        await persistCurrentConversation()
    } finally {
        isSending.value = false
        await nextTick()
        autoResize()
        keepUp()
    }
}

// Placed straight into the tree, so the stream writes its deltas into the node
// the transcript is already rendering. Passing a parent forks a new answer
// beside an existing one instead of extending the head.
const appendBotPlaceholder = (parentId) =>
    appendNode(
        {
            content: '',
            html: '',
            role: 'bot',
            timestamp: Date.now(),
            stats: null,
            citations: null,
            webSearch: null,
            streaming: true,
        },
        parentId,
    )

// A question's images, stored under ids of their own and ready to show. A rewritten
// question gets copies, so that either version can be deleted without the other.
const attachImages = (userMsg, images) => {
    giveConversationId()

    userMsg.images = images.map(({ id, name, width, height, blob }) => {
        // Not waited for: the question is sent from the bytes that are already here.
        persistImage({ id, messageId: userMsg.id, blob, prompt: name }).catch((err) => {
            console.warn('Failed to store an image:', err)
            showToast(`${name} could not be saved. It is gone once you leave this chat.`, {
                type: 'warning',
            })
        })
        return { id, name, width, height, blob, url: createImageUrl(id, blob) }
    })
}

const copyImages = async (images = []) => {
    const copies = []
    for (const image of images) {
        const blob = image.blob ?? (await getImageBlob(image.id).catch(() => null))
        if (blob) copies.push({ ...image, id: nextNodeId(), blob })
    }
    return copies
}

async function send() {
    const prompt = input.value.trim()
    if (!prompt || isPreparingImages.value || !canStartTurn()) return

    input.value = ''
    autoResize()

    // Image mode takes the prompt from the textarea rather than a modal, and
    // pushes its own message pair. The mode stays on afterwards, so several
    // images can be generated in a row until the pill is dismissed.
    if (isImageMode.value) {
        if (editingImage.value) {
            requestImageEdit(prompt, editingImage.value)
        } else {
            requestImage(prompt)
        }
        return
    }

    const userMsg = appendNode({
        content: prompt,
        html: '',
        role: 'user',
        timestamp: Date.now(),
    })
    if (draftImages.value.length) attachImages(userMsg, takeImages())

    scrollToBottom()

    const botMsg = appendBotPlaceholder()
    scrollToBottom()

    await runTurn({ prompt, botMsg })
}

// --- Message actions ---

// The user turn a given assistant reply was answering: its nearest user
// ancestor, which is the same message on every branch that passes through it.
const findPrecedingUserMessage = (botMsg) => findAncestor(botMsg.id, 'user')

// --- Branching ---

// Branch arrows appear on any bubble with siblings. Switching swaps the whole
// conversation below the fork, not just the one bubble, so a follow-up written
// against the old answer is never left stranded under the new one.
async function onSelectBranch(msg, delta) {
    if (refuseWhileBusy()) return
    if (!selectBranch(msg.id, delta)) return

    // Both are anchored to a message id that may have just left the path.
    openStatsFor.value = null
    editingMessageId.value = null

    // The head pointer moved, so the record has to be told where it now points.
    await persistCurrentConversation()

    await nextTick()
    scrollToBottom()
}

const copyToClipboard = async (content, label = 'Copied', write = writeClipboard) => {
    try {
        await write(content)
        showToast(label, { type: 'success', delay: 1500 })
        return true
    } catch (err) {
        showToast(`Could not copy: ${err.message}`, { type: 'warning' })
        return false
    }
}

// Which message's copy button is currently showing its confirmation tick.
const copiedMessageId = ref(null)
let copiedResetTimer = null

const onCopyMessage = async (msg) => {
    const label = msg.role === 'user' ? 'Prompt copied' : 'Answer copied'
    const ok = await copyToClipboard(messageCopyText(msg), label)
    if (!ok) return

    copiedMessageId.value = msg.id
    clearTimeout(copiedResetTimer)
    copiedResetTimer = setTimeout(() => {
        // Only clear if no later copy has claimed the tick in the meantime.
        if (copiedMessageId.value === msg.id) copiedMessageId.value = null
    }, COPY_FEEDBACK_MS)
}

// Regenerates an answer as a sibling of the old one rather than over it. The
// previous reply and everything that followed it stay on their own branch, one
// click away on the switcher, so nothing is discarded and there is nothing to
// confirm away first.
async function onRetryMessage(botMsg, { think } = {}) {
    if (!canStartTurn()) return

    const userMsg = findPrecedingUserMessage(botMsg)

    if (!userMsg) {
        showToast('No prompt available to retry.', { type: 'warning' })
        return
    }

    // An image bubble has no text turn to repeat: sending its prompt down the
    // chat path would answer a picture with prose.
    if (botMsg.isImage) {
        await retryImageMessage(botMsg, userMsg)
        return
    }

    // Hung off the prompt, so the new answer replies to the same question the
    // old one did -- and the history behind it is identical.
    const fresh = appendBotPlaceholder(userMsg.id)

    await nextTick()
    scrollToBottom()
    await runTurn({ prompt: userMsg.content, botMsg: fresh, think })
}

// Only for the model that is chosen now, as the dialog opens with that one.
const canAdjustBudget = (msg) =>
    isLocal.value && (msg.stats?.model || msg.failedModel) === activeModel.value?.id

// Cut off by the output limit, a closed page or an error. Only the last answer: text
// added further up would change what the messages below it reply to.
const canContinue = (msg) =>
    !msg.streaming &&
    !msg.isImage &&
    !!msg.content?.trim() &&
    !!(msg.stats?.truncated || msg.errorText) &&
    getNode(msg.id)?.children.length === 0

// With the same thinking as any other turn, unless the user asks for none.
async function onContinueAnswer(botMsg, { think } = {}) {
    if (!canStartTurn()) return

    const userMsg = findPrecedingUserMessage(botMsg)
    if (!userMsg) return

    const { content, stats, citations, webSearch } = botMsg
    botMsg.errorText = null
    botMsg.interrupted = false
    botMsg.retryWithoutThinking = false
    botMsg.streaming = true

    await nextTick()
    scrollToBottom()
    await runTurn({
        prompt: userMsg.content,
        botMsg,
        think,
        continues: { content, stats, citations, webSearch },
    })
}

// Deletes an exchange: the assistant turn and the user turn it answered, so
// history is never left with a dangling prompt. In a tree that means the whole
// subtree under the prompt -- every alternative answer to it and everything
// they led to -- which is why the count is spelled out before it happens.
async function onDeleteMessage(botMsg) {
    if (refuseWhileBusy()) return

    const node = getNode(botMsg.id)
    if (!node) return

    const target = findPrecedingUserMessage(botMsg) || node
    const doomed = subtreeOf(target.id)
    // Beyond the prompt and the answer being deleted.
    const extra = Math.max(0, doomed.length - 2)

    const ok = await confirm(
        extra
            ? `Delete this exchange and the ${extra} message${extra === 1 ? '' : 's'} branching from it?`
            : 'Delete this exchange?',
        { title: 'Delete exchange', okText: 'Delete', danger: true },
    )

    if (!ok) return

    const removed = deleteSubtree(target.id)
    const withImages = removed.filter((m) => m.imageId || m.images?.length).map((m) => m.id)

    if (withImages.length) {
        try {
            await deleteImagesForMessages(withImages)
        } catch (err) {
            console.warn('Failed to delete images for messages:', err)
        }
    }

    // With its last message gone there is no chat left to keep in the sidebar.
    if (!selectedPath.value.length && currentConversationId.value) {
        await removeConversation(currentConversationId.value)
        showEmptyChat()
        return
    }

    await persistCurrentConversation()
    status.value = 'Exchange deleted'
}

function beginEditPrompt(msg) {
    if (refuseWhileBusy()) return

    // The label is put back when it is sent.
    const isImageEdit = imageAnswerTo(msg)?.imageOp === 'edit'

    editingMessageId.value = msg.id
    editDraft.value = isImageEdit ? msg.content.replace(IMAGE_EDIT_LABEL, '') : msg.content
}

function cancelEditPrompt() {
    editingMessageId.value = null
    editDraft.value = ''
}

function onEditEnter(event, msg) {
    // Enter also confirms an IME composition, which is not a send.
    if (event.isComposing) return

    event.preventDefault()
    confirmEditPrompt(msg)
}

// Rewrites a prompt and re-runs from that point. The rewrite goes in beside
// the original rather than over it, so the old wording and the turns that
// answered it survive on their own branch -- nothing is discarded, so nothing
// needs confirming.
async function confirmEditPrompt(msg) {
    const newPrompt = editDraft.value.trim()

    if (!newPrompt || !canStartTurn()) return

    const node = getNode(msg.id)
    if (!node) return

    const imageAnswer = imageAnswerTo(msg)
    if (imageAnswer && isLocal.value) {
        showToast('Select OpenAI to resend an image prompt.', { type: 'warning' })
        return
    }

    cancelEditPrompt()

    if (imageAnswer) {
        await resendImagePrompt(newPrompt, imageAnswer, node.parentId)
        return
    }

    const images = await copyImages(msg.images)
    // Meanwhile another chat may have been opened, or a question asked in this one.
    if (!getNode(msg.id) || !canStartTurn()) return

    // Same parent as the prompt being rewritten, so both versions answer the
    // same history and the switcher can move between them.
    const userMsg = appendNode(
        {
            content: newPrompt,
            html: '',
            role: 'user',
            timestamp: Date.now(),
        },
        node.parentId,
    )
    if (images.length) attachImages(userMsg, images)

    const botMsg = appendBotPlaceholder(userMsg.id)

    await nextTick()
    scrollToBottom()
    await runTurn({ prompt: newPrompt, botMsg })
}

// --- The file of a chat ---

// Counts the moves to another chat, so that what started in one does not end up in
// the next.
let chatVisit = 0
let fileIsStored = true

async function storeChatFile() {
    const conversationId = currentConversationId.value
    if (fileIsStored || !conversationId) return

    fileIsStored = true
    try {
        await putChatFile({ conversationId, name: docName.value, text: docContext.value })
    } catch (err) {
        console.warn('Failed to store the attached file:', err)
        showToast(`${docName.value} could not be saved. It is gone once you leave this chat.`, {
            type: 'warning',
        })
    }
}

// What the chat being entered has attached, if anything, and its persona. A new one
// gets the persona that was last chosen.
function enterChat({ file, personaId } = {}) {
    chatVisit += 1
    showPersona(personaId)
    fileIsStored = true
    if (file) setDocContext(file.text, file.name)
    else clearDocContext()
}

// --- Images for a question ---

const attachToQuestion = (files) => {
    // Pasted while the box is set to making pictures: a question about them comes first.
    if (isImageMode.value) clearPromptMode()
    addImages(files)
    nextTick(() => promptInput.value?.focus())
}

const isImageFile = (file) => file.type.startsWith('image/')

function onPickImages(event) {
    const files = [...(event.target.files || [])]
    event.target.value = '' // let the same file be chosen again
    if (files.length) attachToQuestion(files)
}

function onPaste(event) {
    const { files, types } = event.clipboardData
    const images = [...files].filter(isImageFile)

    // Cells of a spreadsheet, for one, are copied as text and as a picture of it.
    if (!images.length || types.includes('text/plain')) return

    event.preventDefault()
    attachToQuestion(images)
}

// Files dropped beside the message box would otherwise replace the app in this tab.
const isDropTarget = ref(false)
const bringsFiles = (event) => event.dataTransfer?.types.includes('Files')

function onDragOver(event) {
    if (!bringsFiles(event)) return
    event.preventDefault()
    isDropTarget.value = true
}

function onDragLeave(event) {
    // Also fires on the way from one element to the next inside it.
    if (!event.currentTarget.contains(event.relatedTarget)) isDropTarget.value = false
}

function onDrop(event) {
    isDropTarget.value = false
    if (!bringsFiles(event)) return
    event.preventDefault()

    const files = [...event.dataTransfer.files]
    const images = files.filter(isImageFile)

    const documents = files.filter((file) => !isImageFile(file) && isSupportedDocument(file))
    const others = files.filter((file) => !images.includes(file) && !documents.includes(file))

    if (images.length) attachToQuestion(images)
    droppedFiles.value = documents
    if (others.length) {
        const names = others.map(getBaseName).join(', ')
        showToast(`Unsupported file type: ${names}`, { type: 'warning' })
    }
}

// Documents waiting for the user to say what they are for.
const droppedFiles = shallowRef([])

function onUseDropped(use, dropped) {
    droppedFiles.value = []
    use(dropped)
}

// --- Documents & RAG ---

async function onPickContextFile(event) {
    const file = event.target.files?.[0]
    event.target.value = '' // let the same file be chosen again

    if (file) await addContextFile(file)
}

async function addContextFile(file) {
    const visit = chatVisit

    if (!isSupportedDocument(file)) {
        status.value = `Unsupported file type: ${getBaseName(file)}`
        showToast(`Unsupported file type: ${getBaseName(file)}`, { type: 'warning' })
        return
    }

    try {
        status.value = `Reading ${getBaseName(file)}...`

        const text = await extractTextFromFile(file)

        if (!text.trim()) throw new Error('No readable text found in that file.')
        if (visit !== chatVisit) throw new Error('Another chat was opened in the meantime.')

        setDocContext(text, getBaseName(file))
        fileIsStored = false
        await storeChatFile()

        const note = documentShare.value
            ? `Loaded ${docName.value} (${documentShare.value}). To search all of it, use Add files for embeddings.`
            : `Loaded ${docName.value} as context`

        status.value = note
        showToast(note, { type: 'success' })
    } catch (err) {
        status.value = `Could not add file: ${err.message}`
        showToast(`Could not add file: ${err.message}`, { type: 'error' })
    }
}

async function onPickEmbedFiles(event) {
    const files = [...(event.target.files || [])]
    event.target.value = ''

    await embedFiles(files)
}

async function embedFiles(files) {
    for (const file of files) {
        const name = getBaseName(file)

        if (!isSupportedDocument(file)) {
            status.value = `Skipped unsupported file: ${name}`
            continue
        }

        try {
            status.value = `Reading ${name}...`

            const text = await extractTextFromFile(file)

            if (!text.trim()) {
                status.value = `No readable text in ${name}`
                continue
            }

            const chunks = await embedText(text, name)
            status.value = `Embedded ${chunks} chunks from ${name}`
            showToast(`Embedded ${chunks} chunks from ${name}`, { type: 'success' })
        } catch (err) {
            status.value = `Failed to embed ${name}: ${err.message}`
            showToast(`Failed to embed ${name}: ${err.message}`, { type: 'error' })
        }
    }
}

async function onReindex() {
    try {
        const count = await reindexOutdated()
        const message = `Re-indexed ${count} file${count === 1 ? '' : 's'}`

        status.value = message
        showToast(message, { type: 'success' })
    } catch (err) {
        status.value = `Re-indexing stopped: ${err.message}`
        showToast(status.value, { type: 'error' })
    }
}

async function onClearDocContext() {
    // Not disabled when empty: a dead menu item gives no feedback and no
    // pointer cursor, so the click is answered with an explanation instead.
    if (!docContext.value) {
        showToast('No document context to clear', { type: 'info' })
        return
    }

    clearDocContext()
    fileIsStored = true
    if (currentConversationId.value) {
        try {
            await deleteChatFile(currentConversationId.value)
        } catch (err) {
            console.warn('Failed to delete the attached file:', err)
        }
    }

    status.value = 'Document context cleared'
    showToast('Document context cleared', { type: 'success' })
}

async function onDeleteAllEmbeddings() {
    const ok = await confirm('Delete all embedded vectors? This cannot be undone.', {
        title: 'Delete embeddings',
        okText: 'Delete all',
        danger: true,
    })

    if (!ok) return

    try {
        const cleared = await clearEmbeddings()
        // The store holds one record per chunk, so this counts chunks rather
        // than files.
        const message = `Cleared ${cleared} embedded chunk${cleared === 1 ? '' : 's'}`

        status.value = message
        showToast(message, { type: 'success' })
    } catch (err) {
        console.error('Failed to clear embeddings:', err)
        showToast(`Failed to clear embeddings: ${err.message}`, { type: 'error' })
    }
}

async function onRemoveSource(name) {
    const ok = await confirm(`Remove embeddings for "${name}"?`, {
        title: 'Remove embeddings',
        okText: 'Remove',
        danger: true,
    })

    if (!ok) return

    try {
        await removeSource(name)
        status.value = `Removed embeddings for ${name}`
        showToast(`Removed embeddings for ${name}`, { type: 'success' })
    } catch (err) {
        console.error('Failed to remove embeddings:', err)
        showToast(`Failed to remove embeddings for ${name}: ${err.message}`, { type: 'error' })
    }
}

// --- Personas ---

const showPersonas = ref(false)

async function onChoosePersona(id) {
    choosePersona(id)
    if (!currentConversationId.value) return

    try {
        await setConversationPersona(currentConversationId.value, id)
    } catch (err) {
        console.warn('Failed to save the persona of this chat:', err)
    }
}

// --- Settings dialogs ---

const showBackup = ref(false)
const showConnections = ref(false)
const showImageSettings = ref(false)
const imageDraft = reactive({ ...imageSettings })

function openImageSettings() {
    Object.assign(imageDraft, imageSettings)
    showImageSettings.value = true
}

function applyImageSettings() {
    setImageSettings({ ...imageDraft })
    showImageSettings.value = false
    showToast('Image settings saved', { type: 'success', delay: 1500 })
}

function openRagSettings() {
    Object.assign(ragDraft, ragSettings)
    // One that has been taken out of the server's settings in the meantime.
    const offered = embeddingProviders.value.map((p) => p.id)
    if (offered.length && !offered.includes(ragDraft.embeddingProvider)) {
        ragDraft.embeddingProvider = offered[0]
        ragDraft.minSim = draftEmbedder.value.minSim
    }
    showRagSettings.value = true
}

async function applyRagSettings() {
    const changedModel = changesEmbeddingModel.value

    try {
        await updateRagSettings({ ...ragDraft })
    } catch (err) {
        showToast(err.message, { type: 'warning' })
        return
    }
    // Re-read: the composable clamps, so the draft may not be what was stored.
    Object.assign(ragDraft, ragSettings)
    showRagSettings.value = false
    status.value = 'RAG settings updated'

    const count = outdatedSources.value.length
    if (changedModel && count) {
        showToast(
            `${count} file${count === 1 ? ' has' : 's have'} to be re-indexed to be searched. Press Re-index below the message box.`,
            { type: 'info', delay: 8000 },
        )
    }
}

// --- Conversation sidebar ---

const MISSING_IMAGE_HTML =
    '<em style="color: var(--text-muted)">This image is no longer stored in this browser.</em>'

// Rebuilds the message tree from a stored conversation and reopens it on the
// branch its head pointer names. Stored records hold raw content only, so html
// is re-derived here through the same finalize path a live response ends with.
//
// A record that holds a flat message list is read back by hydrateTree as a
// single unbranched trunk, so it opens unchanged and can be branched from that
// point on.
//
// With a `messageId`, the chat opens at that message, on the branch it is on.
async function onOpenConversation(id, messageId = null) {
    if (refuseWhileBusy()) return

    // Read before anything changes, so a question can never go out without it.
    const visit = ++chatVisit
    const file = await getChatFile(id).catch((err) => {
        console.warn('Failed to read the attached file:', err)
        showToast('The file attached to this chat could not be read.', { type: 'warning' })
    })
    // Meanwhile another chat may have been opened, or a question asked in this one.
    if (visit !== chatVisit || refuseWhileBusy()) return

    const conv = conversations.value.find((c) => c.id === id)
    if (!conv) return

    enterChat({ file, personaId: conv.personaId ?? DEFAULT_PERSONA_ID })

    // The outgoing conversation's blob urls are about to go out of scope.
    releaseAllObjectUrls()
    lastResolvedRagTokens.value = 0

    currentConversationId.value = id
    openStatsFor.value = null
    cancelEditPrompt()

    // Ahead of the messages, or the chat would go to its end when they appear.
    isFollowing.value = messageId === null
    if (!(await showStoredMessages(conv, messageId))) return

    uncoverChat()
    status.value = 'Conversation loaded'
    await nextTick()
    if (messageId === null || !showFoundMessage(messageId)) scrollToBottom()
}

// The message a search led to, which stands out for a moment.
const foundMessageId = ref(null)
const FOUND_MS = 2000
let foundTimer = null

function showFoundMessage(id) {
    const element = chatContainer.value?.querySelector(`[data-message="${CSS.escape(id)}"]`)
    if (!element) return false

    element.scrollIntoView({ block: 'start' })
    foundMessageId.value = getNode(id).id
    clearTimeout(foundTimer)
    foundTimer = setTimeout(() => { foundMessageId.value = null }, FOUND_MS)
    return true
}

// Resolves with false if another chat was opened before it was done.
async function showStoredMessages(conv, openAt) {
    // Every node is hydrated, not just the ones on the selected path: the
    // branch arrows have to be able to walk onto an arm that is off screen.
    const restored = hydrateTree(
        conv,
        (stored) => ({
            role: stored.role === 'assistant' ? 'bot' : 'user',
            content: stored.content || '',
            html: stored.role === 'assistant' ? renderAnswerHtml(stored.content, stored.errorText) : '',
            timestamp: stored.timestamp || Date.now(),
            stats: stored.stats || null,
            images: stored.images?.map((image) => ({ ...image, url: null })),
        }),
        openAt,
    )

    for (const msg of restored) {
        for (const image of msg.images || []) {
            const url = await getImageObjectUrl(image.id)
            if (currentConversationId.value !== conv.id) return false

            image.url = url
            image.isMissing = !url
        }

        if (!msg.image) continue

        msg.isImage = true
        // Kept whether or not the bytes are still there, so a picture that
        // cannot be shown is not also dropped from the record on the next save.
        msg.imageId = msg.image.id
        msg.imagePrompt = msg.image.prompt || ''
        // What Regenerate needs to repeat the request that made this picture.
        msg.imageOp = msg.image.op || null
        msg.imageInstruction = msg.image.instruction || null
        msg.imageSourceId = msg.image.sourceId || null

        // Swap the stored image id for a fresh object url.
        const url = await getImageObjectUrl(msg.image.id)

        // Another chat was opened while this one was still loading.
        if (currentConversationId.value !== conv.id) return false

        if (!url) {
            msg.html ||= MISSING_IMAGE_HTML
            continue
        }

        msg.imageUrl = url
        // Carries no blob: the iterate flow reads the bytes back out of the
        // image store by id when it needs them.
        msg.imageInfo = { id: msg.image.id, prompt: msg.imagePrompt }
    }

    return true
}

// --- Other tabs ---

// Set when the open chat changed in another tab during a turn, which must not lose the
// messages it is writing to.
let isBehind = false

// Shows what another tab has stored: in the sidebar, and in the transcript if that chat
// is open here too. This tab stays on its own branch.
async function catchUp(id) {
    try {
        const conv = await refreshConversation(id)
        if (id !== currentConversationId.value) return

        isBehind = busy.value
        if (isBehind) return

        if (!conv) {
            currentConversationId.value = null
            showEmptyChat()
            showToast('This chat was deleted in another tab.', { type: 'info' })
            return
        }

        await showStoredMessages(conv, headId.value)
        if (!getNode(editingMessageId.value)) cancelEditPrompt()
    } catch (err) {
        console.warn('Failed to read what another tab has saved:', err)
    }
}

// A backup can add messages to the open chat, like another tab.
function onRestored() {
    if (currentConversation.value) catchUp(currentConversationId.value)
}

watch(busy, (isBusy) => {
    if (!isBusy && isBehind) catchUp(currentConversationId.value)
})

function onNewChat() {
    if (refuseWhileBusy()) return

    startNewConversation()
    enterChat()
    lastResolvedRagTokens.value = 0
    clearTranscript()
    input.value = ''
    chatSearch.value = ''
    takeImages()
    status.value = 'Ready'
    uncoverChat()
    nextTick(autoResize)
}

function onRenameConversation(conv) {
    renameTargetId.value = conv.id
    renameDraft.value = conv.title || ''
    showRenameModal.value = true
}

async function confirmRename() {
    const title = renameDraft.value.trim()
    if (!title || !renameTargetId.value) return

    // Marked as user-set so background title generation leaves it alone.
    await renameConversation(renameTargetId.value, title, { generated: true })

    showRenameModal.value = false
    renameTargetId.value = null
    renameDraft.value = ''
}

function onExportConversation(conv) {
    const isCurrent = conv.id === currentConversationId.value
    if (isCurrent && refuseWhileBusy()) return

    // What is on screen, even if saving it failed.
    const markdown = conversationToMarkdown(isCurrent ? { ...conv, tree: serializeTree() } : conv)
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }))

    clickDownloadLink(url, toFileName(conv.title, 'md', 'chat'))
    // Not at once: the browser may still have to start reading it.
    setTimeout(() => URL.revokeObjectURL(url), 10000)
}

async function onDeleteConversation(conv) {
    // A turn in progress would save itself back as a new, empty chat.
    if (conv.id === currentConversationId.value && refuseWhileBusy()) return

    const ok = await confirm(`Delete "${conv.title}"? This cannot be undone.`, {
        title: 'Delete chat',
        okText: 'Delete',
        danger: true,
    })

    if (!ok) return

    const wasCurrent = conv.id === currentConversationId.value

    // The dialog can stay open while a turn starts.
    if (wasCurrent && refuseWhileBusy()) return

    await removeConversation(conv.id)

    if (wasCurrent) showEmptyChat()
}

// Retrieval state has to go with the deleted chat, or the context meter keeps
// counting its documents.
function showEmptyChat() {
    enterChat()
    lastResolvedRagTokens.value = 0
    clearTranscript()
    status.value = 'Ready'
}

async function onSendOrStop() {
    if (longTask.value) {
        longTask.value.abort()
        return
    }

    if (isStreaming.value) {
        await stopStream()
        return
    }

    await send()
}

// --- Response stats ---

// The chat area clips whatever leaves it, so the popover opens on the side of
// its button with more room and scrolls if even that is too short.
const STATS_POPOVER_GAP = 22
const statsPlacement = ref({ below: false, maxHeight: 0 })

const placeStats = (trigger) => {
    const area = chatContainer.value.getBoundingClientRect()
    const button = trigger.getBoundingClientRect()
    const above = button.top - area.top
    const below = area.bottom - button.bottom

    statsPlacement.value = {
        below: below > above,
        maxHeight: Math.floor(Math.max(above, below) - STATS_POPOVER_GAP),
    }
}

const toggleStats = (msg, trigger) => {
    if (openStatsFor.value === msg.id) {
        openStatsFor.value = null
        return
    }

    placeStats(trigger)
    openStatsFor.value = msg.id
}

// --- Code Block Enhancement (Prism + Copy) ---
// Blocks inside `growing`, the nodes a stream is still writing, get their frame but
// no colours yet: highlighting replaces the text node the stream appends to.
function enhanceBlocks(el, growing = []) {
    enhanceCodeBlocks(el, growing)
    addTableButtons(el, growing)
}

// `copy` resolves with whether it worked.
function createCopyButton(label, copy) {
    const copyIcon = '<i class="bi bi-copy px-1"></i>'
    const copiedIcon = '<i class="bi bi-check2 px-1"></i>'

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'btn btn-sm btn-outline-secondary copy-btn'
    btn.setAttribute('aria-label', label)
    btn.innerHTML = copyIcon
    btn.addEventListener('click', async () => {
        if (await copy()) {
            btn.innerHTML = copiedIcon
            setTimeout(() => { btn.innerHTML = copyIcon }, COPY_FEEDBACK_MS)
        }
    })
    return btn
}

// Not on a table that is still being written, which is drawn anew each time.
function addTableButtons(el, growing) {
    el?.querySelectorAll('.table-block:not(:has(> .copy-btn))').forEach((block) => {
        if (growing.some((node) => node.contains(block))) return

        block.append(
            createCopyButton('Copy table', () =>
                copyToClipboard(block.querySelector('table'), 'Table copied', writeTable),
            ),
        )
    })
}

function enhanceCodeBlocks(el, growing = []) {
    if (!el) return
    el.querySelectorAll('pre code').forEach((codeEl) => {
        const pre = codeEl.closest('pre')
        if (!pre || pre.dataset.enhanced === '1') return
        pre.dataset.enhanced = '1'

        const wrapper = document.createElement('div')
        wrapper.className = 'code-block-wrapper'

        // Get language name
        const langClass = [...codeEl.classList].find((c) => c.startsWith('language-'))
        const langName = langClass ? langClass.replace('language-', '') : 'code'

        // Header
        const header = document.createElement('div')
        header.className = 'pre-header d-flex justify-content-between align-items-center'

        const label = document.createElement('span')
        label.className = 'code-lang-label small'
        label.textContent = langName

        const btn = createCopyButton('Copy code', () =>
            copyToClipboard(codeEl.textContent, 'Code copied'),
        )

        header.appendChild(label)
        header.appendChild(btn)

        // Wrap
        pre.parentNode?.insertBefore(wrapper, pre)
        wrapper.appendChild(header)
        wrapper.appendChild(pre)

        if (growing.some((node) => node.contains(codeEl))) return

        // Grammar is fetched on demand, so this resolves after a network
        // round trip for a language not seen before.
        highlightElement(codeEl)
    })
}

watch(
    () => messages.value.length,
    keepUp,
)
</script>

<style>
/*************************************************************
    Layout & Containers
    **************************************************************/
.chat-container {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
}

.chat-wrapper {
    box-sizing: border-box;
    max-width: 1024px;
    margin: 0 auto;
    width: 100%;
}

main.flex-fill,
.chat-wrapper.flex-fill,
.chat-container.flex-fill {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
}

.empty-chat {
    margin: auto;
    padding: 1rem;
    text-align: center;
}

.empty-chat h1 {
    font-size: 1.5rem;
    font-weight: 500;
}

.empty-chat p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.875rem;
}

/* Over the end of the chat, just above the message box. */
main .chat-wrapper {
    position: relative;
}

.jump-btn {
    position: absolute;
    bottom: 12px;
    left: 50%;
    z-index: 30;
    width: var(--control-size);
    height: var(--control-size);
    margin-left: calc(var(--control-size) / -2);
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 50%;
    background: var(--bg-secondary);
    color: var(--text-secondary);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}

.jump-btn:hover,
.jump-btn:focus-visible,
.jump-btn:active {
    border-color: var(--bg-bot) !important;
    background: var(--bg-secondary) !important;
    color: var(--text-primary) !important;
}

/*************************************************************
    Header
    **************************************************************/
.app-header {
    background-color: var(--bg-secondary);
    border-bottom: 1px solid var(--border-color);
}

/*************************************************************
    Custom Tooltip
    **************************************************************/
.tooltip {
    --bs-tooltip-bg: var(--bg-tertiary);
    --bs-tooltip-color: var(--text-primary);
    --bs-tooltip-border-color: var(--border-color);
    z-index: var(--z-tooltip) !important;
    pointer-events: none;
}

.tooltip .tooltip-inner {
    background: #292c38;
    color: var(--text-primary);
    border: 1.5px solid var(--border-color);
    border-radius: 0.375rem;
    padding: var(--space-2) 1rem;
    font-size: 0.8rem;
    font-weight: 600;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    backdrop-filter: blur(8px);
}

/* Directional Tooltip Borders */
.tooltip.bs-tooltip-top .tooltip-arrow::before {
    border-top-color: var(--border-color);
}

.tooltip.bs-tooltip-bottom .tooltip-arrow::before {
    border-bottom-color: var(--border-color);
}

.tooltip.bs-tooltip-start .tooltip-arrow::before {
    border-left-color: var(--border-color);
}

.tooltip.bs-tooltip-end .tooltip-arrow::before {
    border-right-color: var(--border-color);
}

.tooltip-arrow {
    z-index: 5000 !important;
}

/*************************************************************
    Status Indicator Dot
    **************************************************************/
.status-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
}

.connection-text {
    color: var(--text-secondary);
}

/* No room beside the model menu. Still there for screen readers. */
@media (max-width: 575.98px) {
    .connection-text {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
}

/*************************************************************
    Message Appearance & Animation
    **************************************************************/
/* Where a search led to. */
[data-message] {
    scroll-margin-top: 16px;
}

.message-bubble {
    outline: 2px solid transparent;
    outline-offset: 2px;
    transition: outline-color 0.6s ease;
}

.is-found .message-bubble {
    outline-color: var(--bg-bot);
}

.message-fade-in {
    animation: fadeIn 0.3s ease-in;
}

@keyframes fadeIn {
    from {
        opacity: 0;
        transform: translateY(10px);
    }

    to {
        opacity: 1;
        transform: translateY(0);
    }
}

/*************************************************************
    Conversation Sidebar
    **************************************************************/
.app-shell {
    overflow: hidden;
}

/* min-width:0 lets the chat column shrink instead of forcing the shell wider
   than the viewport -- a flex item's default min-width:auto refuses to go
   below its content, and long code blocks are very wide content. */
.min-w-0 {
    min-width: 0;
}

.chat-sidebar {
    display: flex;
    flex-direction: column;
    width: var(--sidebar-width-open);
    min-width: var(--sidebar-width-open);
    flex: 0 0 auto;
    background: var(--bg-secondary);
    border-right: 1px solid rgba(255, 255, 255, 0.05);
    box-shadow: 0 -2px 6px rgba(0, 0, 0, 0.06);
    overflow: hidden;
    transition: width 0.25s ease, min-width 0.25s ease, transform 0.2s ease;
}

.chat-sidebar.closed {
    width: var(--sidebar-width-closed);
    min-width: var(--sidebar-width-closed);
}

.sidebar-top {
    position: relative;
    z-index: 10;
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding: 19px 8px 4px;
}

.sidebar-top::after {
    content: "";
    position: absolute;
    right: 12px;
    bottom: -18px;
    left: 0;
    height: 18px;
    background: linear-gradient(to bottom, var(--bg-secondary), transparent);
    pointer-events: none;
}

.sidebar-new-chat-row {
    gap: 10px;
    white-space: nowrap;
}

.sidebar-toggle-btn,
.new-chat-btn,
.header-btn,
.sidebar-settings-btn {
    width: var(--control-size);
    height: var(--control-size);
    flex: 0 0 var(--control-size);
    padding: 0;
    border: 0;
    border-radius: var(--radius-md);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--text-secondary);
    transition: background-color 0.25s ease, color 0.25s ease;
}

.sidebar-toggle-btn:hover,
.new-chat-btn:hover,
.header-btn:hover,
.sidebar-settings-btn:hover {
    background: var(--bg-primary);
    color: var(--text-primary);
}

.sidebar-toggle-btn i,
.new-chat-btn i,
.header-btn i,
.sidebar-settings-btn i {
    font-size: 1.25rem;
    line-height: 1;
}

.sidebar-title-text {
    color: var(--text-primary);
    font-size: 0.95rem;
    font-weight: 600;
}

.chat-sidebar.closed .sidebar-title-text,
.chat-sidebar.closed .sidebar-scroll-area {
    display: none;
}

.sidebar-scroll-area {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    display: flex;
    flex-direction: column;
}

.chat-search {
    position: relative;
    width: 100%;
    padding: 0 2px;
}

.chat-search .bi {
    position: absolute;
    top: 50%;
    left: 12px;
    transform: translateY(-50%);
    color: var(--text-muted);
    font-size: 0.875rem;
    pointer-events: none;
}

.chat-search input {
    width: 100%;
    height: var(--control-size);
    padding: 0 8px 0 34px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-primary);
    color: var(--text-primary);
    font-size: 0.85rem;
    /* Its own button to clear the text is dark otherwise. */
    color-scheme: dark;
}

.chat-search input::placeholder {
    color: var(--text-placeholder);
}

.chat-search input:focus-visible {
    border-color: var(--bg-bot);
    outline: none;
    box-shadow: 0 0 0 0.2rem rgba(99, 102, 241, 0.25);
}

.sidebar-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow: visible;
    padding-top: 6px;
}

.conversation-empty {
    padding: 12px 16px;
    color: var(--text-muted);
    font-size: 0.85rem;
}

.conversation-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    padding-left: 10px;
    margin: 2px 6px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    font-size: 0.785rem;
    transition: background-color 0.25s ease, border-color 0.25s ease;
}

.conversation-item:hover,
.conversation-item.active,
.conversation-item:active {
    background: var(--bg-highlight);
    border-color: rgba(255, 255, 255, 0.05);
}

.conversation-main {
    flex: 1 1 auto;
    min-width: 0;
    padding: 7px 0;
    border: 0;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
}

.conversation-title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.conversation-menu-wrap {
    flex: 0 0 auto;
}

.conversation-menu-btn {
    width: var(--conversation-menu-width);
    height: var(--conversation-menu-height);
    margin: 1px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    opacity: 0;
    transition: opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.conversation-item:hover .conversation-menu-btn,
.conversation-item.active .conversation-menu-btn,
.conversation-menu-btn:focus-visible,
.conversation-menu-btn[aria-expanded="true"] {
    opacity: 1;
}

.conversation-menu-btn:hover,
.conversation-menu-btn:focus {
    background: var(--bg-primary);
    color: var(--text-primary);
}

.sidebar-list .dropdown-menu {
    min-width: max-content;
    width: max-content;
    padding: 4px;
    white-space: nowrap;
    z-index: var(--z-conversation-menu);
}

.sidebar-bottom {
    position: relative;
    z-index: 10;
    flex: 0 0 auto;
    margin-top: auto;
    padding: 16px 8px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
}

.sidebar-bottom::before {
    content: "";
    position: absolute;
    top: -26px;
    right: 12px;
    left: 0;
    height: 26px;
    background: linear-gradient(to top, var(--bg-secondary), transparent);
    pointer-events: none;
}

.sidebar-backdrop {
    position: fixed;
    inset: 0;
    background-color: rgba(0, 0, 0, 0.5);
    z-index: 1040;
}

/* Below lg the sidebar overlays the chat instead of squeezing it. */
@media (max-width: 991.98px) {
    /* Keep the 56px collapsed rail visible so its own menu button can always
       reopen the overlaid sidebar. The chat clears that rail, while the open
       panel and its backdrop float above the rest of the app. */
    .chat-sidebar {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 0;
        z-index: 1045;
    }

    .chat-main {
        margin-left: var(--sidebar-width-closed);
    }

    .chat-sidebar.is-open {
        width: var(--sidebar-width-open);
        min-width: var(--sidebar-width-open);
    }
}

@media (min-width: 992px) {
    .sidebar-backdrop {
        display: none;
    }
}

/*************************************************************
    Toasts
    **************************************************************/
/* Teleported to <body> so no overflow or stacking context in the app shell
   can clip it. Above the hand-rolled modals, which sit at 1055. */
.app-toasts {
    z-index: 1090;
}

/* Bootstrap sets pointer-events:none on the container so it does not block
   the page; the toasts themselves have to opt back in or the close button
   cannot be clicked. */
.app-toasts .toast {
    --toast-color: var(--text-info);
    pointer-events: auto;
    /* Outlined like the red buttons. Bootstrap marks its own colours !important. */
    border: 1px solid color-mix(in srgb, var(--toast-color) 55%, transparent);
    background-color: var(--bg-secondary) !important;
    color: var(--toast-color) !important;
}

.app-toasts .text-bg-success {
    --toast-color: var(--text-success);
}

.app-toasts .text-bg-warning {
    --toast-color: var(--text-warning);
}

.app-toasts .text-bg-danger {
    --toast-color: var(--text-danger);
}

/*************************************************************
    Model Control (header)
    **************************************************************/
.model-control {
    position: relative;
}

.model-control-btn {
    min-width: 200px;
    max-width: 260px;
    height: 48px;
    padding: 6px 10px;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-color);
    background: var(--bg-primary);
    color: var(--text-primary);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.035);
    transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
}

.model-control-btn:hover,
.model-control-btn:focus,
.model-control-btn:active,
.model-control-btn.show {
    color: var(--text-primary) !important;
    background: var(--bg-primary);
    border-color: var(--bg-bot);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24), 0 0 0 0.18rem rgba(99, 102, 241, 0.12);
}

/* The name gives way first where the header is narrow. */
.persona-btn {
    max-width: 180px;
    height: 48px;
    padding: 6px 12px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-primary);
    color: var(--text-primary);
}

.persona-btn:hover,
.persona-btn:focus,
.persona-btn:disabled,
.persona-btn.show {
    color: var(--text-primary) !important;
    background: var(--bg-primary);
    border-color: var(--border-color);
}

.persona-btn.show,
.persona-btn:focus-visible {
    border-color: var(--bg-bot);
}

.persona-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8rem;
}

.persona-control .dropdown-menu {
    max-width: min(75vw, 290px);
    max-height: min(60dvh, 420px);
    overflow-y: auto;
}

@media (max-width: 767.98px) {
    .persona-name {
        display: none;
    }
}

@media (max-width: 575.98px) {
    .model-control-btn {
        min-width: 0;
        max-width: 144px;
    }

    .persona-btn {
        padding: 6px 9px;
    }
}

.model-control-icon {
    width: 28px;
    height: 28px;
    flex: 0 0 28px;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(99, 102, 241, 0.18);
    color: #c7d2fe;
    font-size: 1rem;
    line-height: 1;
}

.model-control-icon svg {
    display: block;
    width: 20px;
    height: 20px;
}

.model-control-copy {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 5px;
    line-height: 1.15;
    text-align: left;
}

.model-control-title,
.model-control-meta {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.model-control-title {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8rem;
    color: var(--text-primary);
}

.model-control-meta {
    font-size: 0.7rem;
    color: var(--text-muted);
}

.model-control-chevron {
    flex: 0 0 auto;
    color: var(--text-muted);
    font-size: 0.875rem;
    transition: transform 0.18s ease;
}

.model-control-btn.show .model-control-chevron {
    transform: rotate(180deg);
}

/* Two classes, to win over the padding every menu shares further down. */
.model-control .model-control-menu {
    width: 290px;
    max-width: min(75vw, 290px);
    padding: 12px;
    border-radius: var(--radius-sm);
    /* A laptop viewport has to fit the menu plus the composer under it, so the
       whole surface is capped and scrolls if the sections still overflow. */
    max-height: min(72dvh, 600px);
    overflow-y: auto;
    background: var(--bg-secondary) !important;
    border: 1px solid var(--border-color) !important;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.32);
    margin-top: 8px !important;
}

.model-control-section-title {
    font-size: 0.675rem;
    font-weight: 500;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin: 0 0 6px;
}

/* Model tags are case-sensitive, so they are shown as they are. */
.model-control-section-title .text-none {
    text-transform: none;
}

.model-control-hint {
    font-size: 0.72rem;
    color: var(--text-muted);
}

.model-control-note {
    margin-top: 6px;
    font-size: 0.72rem;
    line-height: 1.35;
    color: var(--text-muted);
}

.model-control .model-control-connections {
    --bs-btn-font-size: 0.8rem;
    width: 100%;
    margin-top: 10px;
}

.model-control-divider {
    height: 1px;
    margin: 12px 0;
    background: var(--border-color);
}

/* Bounded: a long model list would otherwise run the menu off the bottom of
   the viewport. The vh term is what keeps it short on a laptop. */
.model-options-list {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-height: min(182px, 30dvh);
    overflow-y: auto;
}

.model-option-row {
    display: flex;
    align-items: center;
    gap: 4px;
}

.model-eject {
    flex: 0 0 auto;
    display: flex;
    padding: 7px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.875rem;
    transition: background-color var(--transition-fast), color var(--transition-fast);
}

.model-eject:hover:not(:disabled),
.model-eject:focus-visible {
    background: var(--bg-highlight);
    color: var(--text-primary);
}

.model-eject:disabled {
    opacity: 0.45;
}

.model-option {
    flex: 1;
    min-width: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    /* 1px of the row's vertical spacing is margin rather than padding, so the
       active and hover fills stop 1px short top and bottom and a highlight
       never touches the row above or below. */
    padding: 3px 9px;
    margin: 1px 0;
    text-align: left;
    font-size: 0.875rem;
    transition: background-color var(--transition-fast), border-color var(--transition-fast);
}

.model-option:hover,
.model-option:focus {
    background: var(--bg-highlight);
    border-color: rgba(255, 255, 255, 0.06);
    outline: none;
}

.model-option.active {
    background: var(--bg-highlight);
    border-color: var(--bg-bot);
}

.model-option-title {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 0.74rem;
    color: var(--text-primary);
}

.model-option-loaded {
    color: #6ee7b7;
}

.model-option-check {
    color: #c7d2fe;
    font-size: 0.875rem;
    flex: 0 0 auto;
}

.reasoning-chip-group {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
}

.reasoning-chip {
    height: 26px;
    padding: 0 12px;
    border-radius: var(--radius-xl);
    border: 1px solid var(--border-color);
    background: var(--bg-primary);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.74rem;
    transition: background-color var(--transition-fast), border-color var(--transition-fast),
        color var(--transition-fast);
}

.reasoning-chip:hover,
.reasoning-chip:focus {
    color: var(--text-primary);
    border-color: var(--bg-bot);
    outline: none;
}

.reasoning-chip.active {
    background: rgba(99, 102, 241, 0.22);
    border-color: var(--bg-bot);
    color: #e0e7ff;
}

.model-control-footer {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
}

.model-stat-card {
    min-width: 0;
    padding: 5px 2px;
    border-radius: var(--radius-sm);
    background: var(--bg-primary);
    border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 4px;
}

.model-stat-content {
    display: flex;
    flex-direction: column;
    width: max-content;
}

.model-stat-label {
    text-align: center;
    font-size: 0.675rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-secondary);
}

.model-stat-value {
    text-align: center;
    font-size: 0.74rem;
    color: var(--text-primary);
}

/*************************************************************
    Prompt Mode Pills
    **************************************************************/
/* With a mode active the row becomes a grid: the textarea takes a full row of
   its own and the controls sit beneath it, which is what makes room for the
   pill next to the plus button. */
.input-area.prompt-mode-active .row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-areas:
        "center center"
        "left   right";
    align-items: center;
    gap: var(--space-2);
}

.input-area.prompt-mode-active .row > .col {
    grid-area: center;
}

.input-area.prompt-mode-active .row > .col-auto:first-child {
    grid-area: left;
    justify-self: start;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
}

.input-area.prompt-mode-active .row > .col-auto:last-child {
    grid-area: right;
    justify-self: end;
}

.input-area.prompt-mode-active .message-input {
    width: 100%;
}

.mode-pills {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.375rem;
}

.pill {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 0.375rem;
    height: var(--control-size-sm);
    padding: var(--space-1) 0.625rem;
    border-radius: 0.375rem;
    font-size: 0.875rem;
    background: var(--bg-tertiary);
    color: var(--text-secondary);
    border: 1px solid var(--border-color);
}

.pill:hover {
    background-color: var(--bg-secondary);
}

.pill .close {
    margin-left: 0.275rem;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: none;
    background: transparent;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    line-height: 1;
}

.pill .close:focus {
    outline: 2px solid rgba(0, 0, 0, 0.2);
    outline-offset: 1px;
}

.pill-icon {
    display: inline-flex;
    align-items: center;
    margin-right: 0.5em;
    vertical-align: middle;
}

/*************************************************************
    Input Action Control (footer)
    **************************************************************/
.action-control-btn {
    background: var(--bg-secondary) !important;
    color: var(--text-secondary) !important;
    width: var(--control-size);
    height: var(--control-size);
    padding: 0;
    border: 1px solid var(--border-color) !important;
    border-radius: var(--radius-sm);
}

.action-control-btn:hover,
.action-control-btn:active,
.action-control-btn.show {
    color: var(--text-primary) !important;
    border-color: var(--bg-bot) !important;
}

.control-h-36 {
    height: 36px;
}

/* The menu opens upward out of the footer; without an explicit bottom anchor
   Bootstrap's static display leaves it clipped by the input area. */
.dropup .dropdown-menu {
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    min-width: 240px;
    max-height: min(70vh, 420px);
    overflow-y: auto;
}

/* Bootstrap's light dropdown variables otherwise win for menus outside the
   composer (notably the conversation three-dot menu). Theme the shared menu
   surface once so every dropdown looks alike. */
.dropdown-menu {
    --bs-dropdown-bg: var(--bg-secondary);
    --bs-dropdown-color: var(--text-secondary);
    --bs-dropdown-border-color: var(--border-color);
    --bs-dropdown-link-color: var(--text-secondary);
    --bs-dropdown-link-hover-color: var(--text-primary);
    --bs-dropdown-link-hover-bg: var(--bg-highlight);
    padding: 6px 2px;
    background-color: var(--bg-secondary) !important;
    border-color: var(--border-color) !important;
}

/* Buttons do not get a pointer cursor by default, and every item in this
   menu is a <button>. */
.cursor-pointer,
.dropdown-menu .dropdown-item:not(:disabled) {
    cursor: pointer;
}

.dropdown-menu .dropdown-item {
    width: 96%;
    margin: 0 auto 2px;
    padding: 2px 8px;
    /* Bootstrap's 1rem items are a size too large for these menus, and the
       icons, being glyphs, ride along with it. */
    font-size: 0.875rem;
    color: var(--text-secondary);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
}

.dropdown-menu .dropdown-item:hover:not(:disabled),
.dropdown-menu .dropdown-item:focus:not(:disabled),
.dropdown-menu .dropdown-item:active:not(:disabled) {
    background-color: var(--bg-highlight) !important;
    border-color: rgba(255, 255, 255, 0.05);
    color: var(--text-primary);
}

.dropdown-menu .dropdown-item:disabled {
    color: var(--text-muted);
}

.dropdown-menu .dropdown-item-danger {
    color: var(--text-danger) !important;
}

/* Destructive choices are outlined rather than receiving the shared purple
   selection fill. */
.dropdown-menu .dropdown-item-danger:hover:not(:disabled),
.dropdown-menu .dropdown-item-danger:focus:not(:disabled) {
    background-color: transparent !important;
    border-color: var(--bs-danger) !important;
    color: var(--bs-danger) !important;
}

.dropdown-menu .dropdown-item-danger:active:not(:disabled) {
    background-color: rgba(var(--bs-danger-rgb), 0.2) !important;
    border-color: var(--bs-danger) !important;
    color: var(--bs-danger) !important;
}

.dropdown-menu .dropdown-divider {
    margin: 6px 0;
    border-top-color: var(--border-color);
}

/* The conversation menu holds two short items, so they are sized to their
   content rather than to the shared menu's width. */
.sidebar-list .dropdown-menu .dropdown-item {
    min-width: max-content;
    width: 100%;
    margin: 0;
    padding: var(--space-1) var(--space-3);
    text-align: left;
    white-space: nowrap;
}

.websearch-check {
    color: var(--bs-success);
}

/*************************************************************
    Sidebar Settings Button
    **************************************************************/
.sidebar-settings-btn {
    width: var(--control-size);
    height: var(--control-size);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-radius: var(--radius-sm);
}

/*************************************************************
    Streaming Indicators
    **************************************************************/
/* Applied for the whole streaming lifetime, dots included: the min-width below
   depends on it, and without that the bubble collapses and the dots pile up.
   The border light is what waits for the first token. */
.bot-message.streaming {
    position: relative;
    overflow: hidden;
}

/* What a finished answer gains eases in while the border light, which outlives the
   stream by the length of its fade, goes out. */
.bot-message:has(> .streaming-border) :is(.message-actions, .response-citations, .web-search-note) {
    animation: easeIn 0.7s ease-out;
}

@keyframes easeIn {
    from {
        opacity: 0;
    }
}

/* Gives the typing dots room before any text exists, and stops a one-word
   first token from making the bubble snap narrow then widen again. */
.bot-message.streaming .message-content {
    min-width: 4em;
}

.message-error {
    margin: 0.25rem;
    color: var(--text-danger);
}

/* Shown while waiting for the first token. An explicit three-column grid is
   used rather than relying on flex sizing: each dot owns a separate 9px track,
   so the indicator cannot collapse into three dots painted at one position. */
.typing-dots {
    display: grid;
    grid-template-columns: repeat(3, 9px);
    column-gap: 8px;
    align-items: center;
    width: 43px;
    min-width: 43px;
    margin-inline: auto;
}

.typing-dot {
    position: static;
    box-sizing: border-box;
    width: 9px;
    min-width: 9px;
    height: 9px;
    margin: 0;
    padding: 0;
    border-radius: 50%;
    background: var(--text-secondary);
    opacity: 0.5;
    display: block;
    transform-origin: center bottom;
    transform: translateY(0) scale(1);
    will-change: transform, opacity;
    animation: typing-bounce 1.25s cubic-bezier(0.34, 1.56, 0.64, 1) infinite;
}

.typing-dot:nth-child(2) {
    animation-delay: 0.15s;
}

.typing-dot:nth-child(3) {
    animation-delay: 0.3s;
}

@keyframes typing-bounce {

    0%,
    80%,
    100% {
        transform: translateY(0) scale(1);
        opacity: 0.35;
    }

    40% {
        transform: translateY(-3px) scale(1.15);
        opacity: 1;
    }
}

/* The dots are decorative; users who have asked for less motion get still ones. */
@media (prefers-reduced-motion: reduce) {
    .typing-dot {
        animation: none;
        opacity: 0.6;
    }
}

/*************************************************************
    Message Actions
    **************************************************************/
.message-actions {
    position: relative;
    display: flex;
    gap: 2px;
    margin-top: 4px;
    transition: opacity 0.15s ease;
}

/* The response row is separated from the answer by a rule spanning the
   bubble. */
.bot-message .message-actions {
    width: 100%;
    align-items: center;
    border-top: 1px solid var(--border-color);
    margin-top: 0.75rem;
    padding-top: 0.5rem;
    /* The bubble's own p-3 would otherwise leave far more air below the row
       than the rule leaves above it. */
    margin-bottom: -0.5rem;
    min-height: 30px;
}

/* The prompt row sits under the user bubble, outside its accent fill, so it is
   revealed on hover of the whole column. Reserved space rather than
   display:none, so revealing it does not reflow what is under the cursor. */
.user-actions {
    opacity: 0;
    margin-top: 6px;
    gap: 2px;
}

.user-col:hover .user-actions,
.user-actions:focus-within {
    opacity: 1;
}

/* Outside the bubble the row sits on the page background, so the resting state
   is bare text; only the moused-over button picks up a grey plate. */
.user-actions .msg-action {
    padding: 3px 6px;
    color: var(--text-primary);
    background: transparent;
    border-color: transparent;
}

.user-actions .msg-action:hover:not(:disabled) {
    color: var(--text-primary);
    background: var(--bg-tertiary);
    border-color: transparent;
}

/* Branch switcher. A fieldset for the grouping semantics only, so its default
   border, padding and margin all have to go. */
.branch-nav {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
}

.branch-count {
    font-size: 0.7rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    user-select: none;
}

/* The prompt row is revealed on hover, but the switcher beside it is not: an
   alternative wording has to advertise itself. */
.user-action-row {
    display: flex;
    align-items: center;
    gap: 4px;
}

.user-action-row .branch-nav {
    margin-top: 6px;
}

.user-action-row .branch-nav .msg-action {
    padding: 3px 6px;
    color: var(--text-primary);
    background: transparent;
    border-color: transparent;
}

.user-action-row .branch-nav .msg-action:hover:not(:disabled) {
    background: var(--bg-tertiary);
}

.msg-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px 6px;
    font-size: 0.75rem;
    line-height: 1;
    color: var(--text-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
}

.msg-action:hover:not(:disabled) {
    color: var(--text-primary);
    background: var(--bg-tertiary);
    border-color: var(--border-color);
}

.msg-action:disabled {
    opacity: 0.4;
    cursor: default;
}

/* Touch devices have no hover, so these would otherwise be unreachable. */
@media (hover: none) {
    .user-actions,
    .conversation-menu-btn {
        opacity: 1;
    }
}

/* The user column is content-sized, so the edit form needs a floor of its own
   or the textarea collapses to its intrinsic width. */
.edit-prompt-box {
    min-width: min(420px, 60vw);
}

/* Off the accent colour while a prompt is edited: Send has the same blue, and Cancel
   is too faint on it. */
.user-message:has(.edit-prompt-box) {
    background-color: var(--bg-secondary);
}

.edit-prompt-box textarea {
    background-color: var(--bg-primary);
    color: var(--text-primary);
    border-color: var(--border-color);
    resize: vertical;
}

.edit-prompt-box textarea:focus {
    background-color: var(--bg-primary);
    color: var(--text-primary);
    border-color: var(--bg-accent);
    box-shadow: 0 0 0 0.2rem rgba(37, 99, 235, 0.25);
}

/*************************************************************
    Context Widget
    **************************************************************/
.context-widget {
    min-width: 88px;
    max-width: 120px;
    height: 37px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    padding: 6px 10px;
    border: 1px solid var(--border-color);
    border-radius: 6px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    transition: border-color 0.18s ease, background 0.18s ease;
}

.context-widget:hover,
.context-widget:focus {
    background: var(--bg-primary);
    border-color: var(--bg-accent);
    cursor: pointer;
}

.context-widget-bar {
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
}

.context-widget-bar-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: var(--bs-success);
    transition: width 0.18s ease, background-color 0.18s ease;
}

.context-widget-body {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    line-height: 1.1;
}

.context-widget-text {
    font-size: 0.675rem;
    color: var(--text-muted);
    white-space: nowrap;
}

.context-widget.warning .context-widget-bar-fill {
    background: var(--bs-warning);
}

.context-widget.danger .context-widget-bar-fill {
    background: var(--bs-danger);
}

/* Anchored above the widget: it lives in the footer, so opening downward
   would put it off screen. */
.context-pop {
    position: absolute;
    bottom: calc(100% + 8px);
    right: 0;
    z-index: 1060;
    min-width: 230px;
}

/*************************************************************
    Citations & Embedded Sources
    **************************************************************/
.response-citations {
    margin-top: 6px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    color: var(--text-muted);
    font-size: 0.72rem;
}

/* Lines up with the sources above it. */
.web-search-note {
    margin-top: 4px;
    color: var(--text-muted);
    font-size: 0.72rem;
}

.citations-label {
    opacity: 0.8;
}

.citation-chip {
    padding: 1px 6px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    /* Long file names must not stretch the bubble. */
    max-width: 100%;
    overflow-wrap: anywhere;
}

a.citation-chip {
    color: var(--text-info);
    text-decoration: none;
}

a.citation-chip:hover,
a.citation-chip:focus-visible {
    border-color: var(--text-info);
}

/* Bounded so a large index scrolls inside the modal rather than pushing the
   Apply button off screen. */
.embedding-sources-list {
    max-height: 180px;
    overflow-y: auto;
    font-size: 0.8rem;
    color: var(--text-secondary);
}

.form-select:focus {
    border-color: var(--bg-bot) !important;
    box-shadow: 0 0 0 0.2rem rgba(99, 102, 241, 0.25) !important;
}

/* Bootstrap's chevron is a dark inline svg, invisible on this surface. */
.form-select {
    --bs-form-select-bg-img: url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3e%3cpath fill='none' stroke='%239ca3af' stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='m2 5 6 6 6-6'/%3e%3c/svg%3e");
}

#imageSettingsModal .form-select {
    max-width: 260px;
    font-size: 0.85rem;
}

#imageSettingsModal .form-label {
    font-size: 0.875rem;
    margin: 0.25em;
}

#imageSettingsModal .form-text {
    margin-left: 4px;
    margin-top: 0.125rem;
    font-size: 0.75rem;
    color: var(--text-muted);
}

/* RAG settings controls: number fields are short, so full-width Bootstrap
   inputs would overstate them. */
#ragSettingsModal .form-select {
    font-size: 0.85rem;
}

#ragSettingsModal .form-control {
    max-width: 150px;
    font-size: 0.85rem;
    padding: 0.25em 0.25em 0.25em 0.5em;
}

#ragSettingsModal .form-label {
    font-size: 0.875rem;
    margin: 0.25em;
}

#ragSettingsModal .form-text {
    margin-left: 4px;
    margin-top: 0.125rem;
    font-size: 0.75rem;
    color: var(--text-muted);
}

.embedding-sources-list .form-check {
    padding-left: 0;
}

/*************************************************************
    Per-response Stats
    **************************************************************/
/* Anchored inside the bubble, which is position:relative, so it scrolls with
   the message instead of floating over the viewport. */
.stats-popover {
    position: absolute;
    left: 0;
    bottom: calc(100% + 6px);
    /* Over the timestamp, which shows on hover at 1000. */
    z-index: 1001;
    margin-bottom: 0;
    overflow-y: auto;
}

.stats-popover.below {
    top: calc(100% + 6px);
    bottom: auto;
}

/*************************************************************
    Message Timestamp (Bot Only, Hover to Show)
    **************************************************************/
.message-timestamp {
    position: absolute;
    top: 2px;
    /* Anchored by its left edge so it always starts just past the bubble,
       whatever the label's width. */
    left: 100%;
    margin-left: 6px;
    background-color: var(--bg-primary);
    color: var(--text-secondary);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.7rem;
    white-space: nowrap;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    z-index: 1000;
    backdrop-filter: blur(4px);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
    transition: opacity 0.2s, visibility 0.2s;
}

.bot-message:hover .message-timestamp {
    opacity: 1;
    visibility: visible;
}

/* Responsive Timestamp on Mobile */
@media (max-width: 768px) {
    .message-timestamp {
        top: 3px;
        font-size: 0.65rem;
        padding: 2px 5px;
    }
}

/*************************************************************
    Avatar & Message Bubbles
    **************************************************************/
.chat-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: var(--bg-bot);
}

/* Holds the bubble plus, for user turns, the action row that sits below it. */
.message-col {
    display: flex;
    flex-direction: column;
    max-width: 78%;
    min-width: 0;
}

.user-col {
    align-items: flex-end;
}

.bot-col {
    align-items: flex-start;
}

.message-bubble {
    max-width: 100%;
    overflow-wrap: break-word;
    position: relative;
    margin-top: .175rem;
}

/* User & Bot Message Bubbles */
.user-message {
    background-color: var(--bg-accent);
    border-top-right-radius: .1rem !important;
}

.bot-message {
    background-color: var(--bg-secondary);
    border-top-left-radius: .1rem !important;
}

/*************************************************************
    Input Areas
    **************************************************************/
.input-area {
    background-color: var(--bg-tertiary);
    border: 1px solid var(--border-color);
}

/* Where a file that is dragged over the chat will go. */
.input-area.is-drop-target {
    border-color: var(--bg-bot);
    box-shadow: 0 0 0 0.2rem rgba(99, 102, 241, 0.25);
}

/* General Input Style, DRY via grouping */
.form-control,
.form-select,
.message-input {
    background-color: var(--bg-secondary) !important;
    border: 1px solid var(--border-color) !important;
    color: var(--text-primary) !important;
}

.form-control:focus {
    border-color: var(--bg-bot) !important;
    box-shadow: 0 0 0 0.2rem rgba(99, 102, 241, 0.25) !important;
}

.form-control::placeholder,
.message-input::placeholder {
    color: var(--text-placeholder);
}

/* Message Input Specific Styles */
.message-input {
    resize: none;
    overflow-y: hidden;
    min-height: 40px;
    max-height: 200px;
    background-color: transparent !important;
    border: none !important;
    line-height: 1.5;
    overflow-wrap: break-word;
}

.message-input:focus {
    box-shadow: none !important;
    border: none !important;
}

/* Mobile Responsiveness */
@media (max-width: 768px) {
    .message-input {
        max-height: 160px;
    }

    .input-area {
        margin: 0 -0.5rem;
        border-radius: 0.5rem !important;
    }
}

/* On a phone the buttons leave no room for the text, so it gets a row of its own above
   them. This replaces the grid of a prompt mode, whose pills can need the whole width:
   the last buttons then move to a third row. */
@media (max-width: 575.98px) {
    .input-area .row,
    .input-area.prompt-mode-active .row {
        display: flex;
        flex-wrap: wrap !important;
    }

    .input-area .pill {
        white-space: nowrap;
    }

    .input-area .row > .col {
        flex: 0 0 100%;
        order: -1;
    }

    .input-area .row > .col-auto:last-child {
        margin-left: auto;
    }
}

/*************************************************************
    Message Content: Code Blocks, Inline Code, Lists, Headings
    **************************************************************/
/* Code Block Wrapper */
.code-block-wrapper {
    position: relative;
    margin: 0.75rem 0;
    border: 1px solid var(--border-color);
    border-radius: 0.375rem;
    display: flex;
    flex-direction: column;
}

.code-block-wrapper:hover .copy-btn,
.table-block:hover .copy-btn,
.copy-btn:focus-visible {
    opacity: 1;
}

/* Code Styling */
.message-content pre {
    background-color: var(--bg-primary) !important;
    border: none;
    border-bottom-left-radius: 0.375rem;
    border-bottom-right-radius: 0.375rem;
    margin: 0;
    overflow: auto;
    padding: 1rem !important;
}

.message-content pre>code {
    display: block;
    padding: 0 0.375rem;
}

/* Remove unwanted default code block styling */
pre[class*="language-"] {
    margin: 0 !important;
}

/* Inline code styling */
.message-content code:not(pre code) {
    background-color: var(--bg-tertiary);
    color: var(--text-primary);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.875em;
}

/* Darker than other inline code, to keep the link colour readable. */
.message-content a code:not(pre code) {
    background-color: var(--bg-primary);
    color: inherit;
}

/* Code Block Header & Lang Label */
.pre-header {
    background-color: var(--bg-primary);
    padding: 0.15rem 1rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid var(--border-color);
    border-top-left-radius: 0.375rem;
    border-top-right-radius: 0.375rem;
}

.code-lang-label {
    user-select: none;
    color: var(--text-secondary);
}

/* Lists (Ul & Ol) */
.message-content ol {
    list-style: none;
    counter-reset: list-counter;
}

.message-content ul,
.message-content ol {
    padding-left: 0.5rem;
}

.message-content ol>li {
    counter-increment: list-counter;
    margin-bottom: 0.5rem;
    position: relative;
}

.message-content ol>li::before {
    content: counter(list-counter) ".";
    color: var(--bg-bot);
    font-weight: bold;
    margin-right: 0.5rem;
    display: inline-block;
    text-align: right;
}

.message-content ul>li {
    margin-bottom: 0.25rem;
    margin-left: 1.25rem;
    position: relative;
}

/* Tables */
.message-content .table-block {
    position: relative;
    width: fit-content;
    max-width: 100%;
    /* Room for the button, also while the table is written and has none yet. */
    margin: 0.75rem 0 2rem;
}

/* Under the table, as inside it would cover the text of a wide one. */
.message-content .table-block .copy-btn {
    position: absolute;
    top: 100%;
    right: 0;
    margin: 0;
    border-color: transparent;
    transform-origin: top right;
}

.message-content .table-scroll {
    overflow-x: auto;
    border: 1px solid var(--border-color);
    border-radius: 0.375rem;
}

.message-content th,
.message-content td {
    min-width: 3.5rem;
    padding: 0.5rem 0.75rem;
    vertical-align: top;
}

.message-content th {
    background-color: var(--bg-tertiary);
    /* Closes the faint gap that a scaled display leaves between two cells. */
    box-shadow: 1px 0 var(--bg-tertiary);
    font-weight: 600;
    vertical-align: middle;
}

/* Centres the capitals, as the space in the line around them is uneven. The padding
   makes up for the part of the line that this cuts off. */
@supports (text-box: trim-both cap alphabetic) {
    .message-content th {
        padding-block: 0.875rem;
        text-box: trim-both cap alphabetic;
    }
}

.message-content td {
    border-top: 1px solid var(--border-color);
    color: var(--text-table);
}

/* Bootstrap sets the alignment of title cells, which wins over the attribute that
   Markdown's own alignment becomes. */
.message-content th[align="right"] {
    text-align: right;
}

.message-content th[align="center"] {
    text-align: center;
}

/* Message paragraphs and headings */
.message-content p {
    margin: 0.25rem;
}

.message-content li>p {
    display: inline;
}

/* Bootstrap's own sizes are for a page. These stay close to the text of an answer. */
.message-content :is(h1, h2, h3, h4, h5, h6) {
    margin: 1rem 0.25rem 0.375rem;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.35;
}

.message-content h1 {
    font-size: 1.25rem;
}

.message-content h2 {
    font-size: 1.125rem;
}

.message-content h3 {
    font-size: 1rem;
}

.message-content > :is(h1, h2, h3, h4, h5, h6):first-child {
    margin-top: 0.25rem;
}

/*************************************************************
    Buttons & Interactions
    **************************************************************/
.btn {
    line-height: var(--bs-btn-line-height) !important;
    font-size: var(--bs-btn-font-size) !important;
}

.btn-primary {
    background-color: var(--bg-accent);
    border-color: var(--bg-accent);
    transition: all 0.2s ease;
}

.btn-primary:hover:not(:disabled) {
    background-color: #1d4ed8;
    border-color: #1d4ed8;
}

.btn-primary:disabled {
    background-color: var(--bg-accent);
    border-color: var(--bg-accent);
    cursor: not-allowed;
    opacity: 0.45;
}

.btn-primary:not(:disabled) {
    animation: buttonEnable 0.3s ease;
}

@keyframes buttonEnable {
    from {
        transform: scale(0.95);
        opacity: 0.8;
    }

    to {
        transform: scale(1);
        opacity: 1;
    }
}

.btn .bi-trash {
    margin: -0.5rem;
}

.btn-outline-secondary:hover {
    background-color: var(--bg-secondary);
    border-color: var(--bg-secondary);
}

/* Copy-to-Clipboard Button */
.copy-btn {
    z-index: 10;
    opacity: 0.4;
    transition: all 0.2s;
    transform: scale(0.785);
    margin-right: -0.85rem;
}

/* A generated image is at least 1024px on its short edge, which would other-
   wise fill the bubble. Shown at a readable size in the transcript; the anchor
   around it opens the full-resolution blob in a new tab.

   The bubble is shrink-to-fit, so its width comes from the max-content width
   of what is inside. Both children therefore carry the cap as a plain length:
   a percentage max-width (or one inside min()) is indefinite during intrinsic
   sizing and gets ignored, so the caption's unwrapped text would set the
   bubble width -- the image would stay 340px and the rest would be empty
   space. The wrapper keeps the percentage guard, where it only limits used
   width. */
.img-block-wrapper {
    max-width: 100%;
}

.chat-image {
    display: block;
    width: 100%;
    max-width: var(--chat-image-max);
    height: auto;
    border-radius: 7px;
    cursor: zoom-in;
}

/* The one the next prompt will change. */
.chat-image.is-editing {
    outline: 2px solid var(--bg-bot);
    outline-offset: 2px;
}

/* Less its own left margin: wider, it would stretch the block past the image, and
   the buttons are placed from the edge of the block. */
.image-caption {
    max-width: calc(var(--chat-image-max) - 0.5rem);
}

.img-block-wrapper .img-download-btn {
    border: none;
    outline: none;
    background: rgba(40, 40, 56, 0.65);
    color: #f9fafb;
    border-radius: .375rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    transition: background 0.18s, opacity 0.22s;
    box-shadow: 0 1px 8px #0002;
}

.img-block-wrapper .img-download-btn .bi {
    font-size: 16px;
    line-height: 1;
}

.img-block-wrapper .img-download-btn:hover,
.img-block-wrapper .img-download-btn:focus {
    background: #141529;
    color: #60a5fa;
    opacity: 1;
}

.pill-icon .bi-image {
    font-size: 1.25rem;
}

.modal {
    /* Bootstrap's light theme would draw the lines inside almost white. */
    --bs-border-color: var(--border-color);
}

.modal .modal-content {
    background: var(--bg-secondary);
    color: var(--text-primary);
}

.btn-modal-cancel:hover {
    border-color: var(--text-primary);
}

</style>