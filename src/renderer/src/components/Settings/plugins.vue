<template>
  <div class="page">
    <!-- <TitleBarControls title="插件管理" :show-back="true" class="header"></TitleBarControls> -->
    <div class="plugins-container">
      <div class="plugin-actions-hearder">
        <div class="plugins-title-row">
          <div>
            <slot name="navigation"><h2>插件管理</h2></slot>
            <p class="plugins-subtitle">
              已安装 {{ listedPlugins.length }} 个插件
              <span class="plugins-subtitle-divider" aria-hidden="true">·</span>
              {{ enabledPluginCount }} 个运行中
            </p>
          </div>
          <div class="manager-actions">
            <t-button theme="default" variant="outline" aria-haspopup="dialog" @click="showManagerSettings = true">
              <template #icon><t-icon name="setting" /></template> 管理设置
            </t-button>
            <t-button theme="primary" @click="openInstallDialog">
              <template #icon><t-icon name="add" /></template> 添加插件
            </t-button>
          </div>
        </div>

        <PluginManagerSettings v-if="showManagerSettings" @close="showManagerSettings = false" />
        <div class="plugin-toolbar">
          <t-input
            v-model="pluginSearch"
            clearable
            placeholder="搜索插件名称、作者或平台"
            aria-label="搜索插件名称、作者或平台"
            class="plugin-search"
          >
            <template #prefix-icon><t-icon name="search" /></template>
          </t-input>
          <t-radio-group v-model="pluginFilter" variant="default-filled" size="small">
            <t-radio-button value="all">全部 {{ listedPlugins.length }}</t-radio-button>
            <t-radio-button value="enabled">运行中 {{ enabledPluginCount }}</t-radio-button>
            <t-radio-button value="disabled">未使用 {{ disabledPluginCount }}</t-radio-button>
          </t-radio-group>
          <t-button theme="default" variant="outline" :loading="loading" @click="refreshPlugins">
            <template #icon><t-icon name="refresh" /></template> 刷新
          </t-button>
        </div>

        <div v-if="updatablePlugins.length > 0" class="market-update-banner" role="status">
          <div class="update-banner-copy">
            <t-icon name="arrow-up-circle" class="update-banner-icon" />
            <div>
              <strong>发现 {{ updatablePlugins.length }} 个社区插件有新版本可用</strong>
              <span>
                {{
                  updatablePlugins
                    .slice(0, 3)
                    .map((item) => `${item.entry.name} v${item.entry.version}`)
                    .join('、')
                }}{{ updatablePlugins.length > 3 ? ' 等' : '' }}
              </span>
            </div>
          </div>
          <div class="update-banner-actions">
            <t-button theme="default" variant="outline" size="small" @click="emit('open-market')">
              查看市场
            </t-button>
            <t-button
              theme="primary"
              size="small"
              :loading="batchUpdatingPlugins"
              @click="handleBatchQuickUpdate"
            >
              一键更新全部
            </t-button>
          </div>
        </div>

        <div class="plugin-import-dialog-anchor">
          <!-- 导入方式选择对话框 -->
          <t-dialog
            :visible="importMethodDialog"
            :close-btn="true"
            attach="body"
            confirm-btn="确定"
            cancel-btn="返回"
            :on-confirm="handleImport"
            :on-close="() => (importMethodDialog = false)"
            :on-cancel="backToTypeSelection"
          >
            <template #header>添加插件</template>
            <template #body>
              <div class="import-method-container">
                <div v-if="guestAdapters.length" class="guest-format-picker">
                  <label>插件格式</label>
                  <t-select v-model="importFormat" :options="importFormats" />
                  <p v-if="importFormat === 'ceru'" class="hint-text">
                    支持 v2 / v3 插件，自动识别运行环境。
                  </p>
                </div>
                <t-radio-group
                  v-model="importMethod"
                  variant="primary-filled"
                  default-value="local"
                >
                  <t-radio-button value="local">本地导入</t-radio-button>
                  <t-radio-button value="online">在线导入</t-radio-button>
                </t-radio-group>

                <div v-if="importMethod === 'online'" class="online-input-container">
                  <t-input
                    v-model="onlineUrl"
                    placeholder="请输入插件下载地址"
                    size="large"
                    style="margin-top: 15px"
                  />
                  <p class="hint-text">支持 HTTP/HTTPS 链接，插件文件为单个 .js 文件</p>
                </div>

                <div v-else class="local-hint-container">
                  点击“确定”选择要导入的插件文件，也可以直接把 .js 插件文件拖入窗口
                </div>
              </div>
            </template>
          </t-dialog>
        </div>
      </div>

      <div v-if="loading && !plugins.length" class="loading">
        <div class="spinner"></div>
        <span>加载中...</span>
      </div>

      <div v-else-if="error" class="error-state">
        <t-icon name="error-circle" style="font-size: 48px; color: #dc3545" />
        <p>加载插件时出错</p>
        <p class="error-message">{{ error }}</p>
        <t-button theme="default" @click="refreshPlugins">
          <template #icon><t-icon name="refresh" /></template> 重试
        </t-button>
      </div>

      <div v-else-if="listedPlugins.length === 0" class="empty-state">
        <t-icon name="app" style="font-size: 48px" />
        <p>暂无已安装的插件</p>
        <p class="hint">点击"添加插件"按钮，或把 .js 插件文件拖入窗口</p>
      </div>

      <div v-else-if="filteredPlugins.length === 0" class="empty-state filtered-empty">
        <t-icon name="search-error" style="font-size: 40px" />
        <p>没有匹配的插件</p>
        <t-button theme="default" variant="outline" @click="clearPluginFilters()"
          >清除筛选</t-button
        >
      </div>

      <div
        v-else
        ref="listViewport"
        class="plugin-list"
        role="region"
        aria-label="已安装的插件"
        tabindex="0"
        @scroll="rememberListScroll"
      >
        <TransitionGroup name="plugin-card-flip">
          <div
            v-for="plugin in filteredPlugins"
            :key="plugin.pluginId"
            class="plugin-item"
            :class="{ selected: plugin.enabled }"
          >
          <div
            class="plugin-mark"
            :class="{
              active: plugin.enabled,
              'is-adapter': plugin.descriptor?.guestAdapters?.length
            }"
            aria-hidden="true"
          >
            <svg
              v-if="!plugin.descriptor?.guestAdapters?.length"
              class="plugin-record"
              viewBox="0 0 80 80"
              fill="none"
            >
              <circle cx="40" cy="40" r="31" fill="currentColor" />
              <g stroke="white" stroke-opacity=".2">
                <circle cx="40" cy="40" r="26" />
                <circle cx="40" cy="40" r="22" />
                <circle cx="40" cy="40" r="18" />
                <path
                  d="M18 27a26 26 0 0 1 18-13M62 53a26 26 0 0 1-18 13"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </g>
              <circle cx="40" cy="40" r="11" fill="var(--td-brand-color, #ff527c)" />
              <circle cx="40" cy="40" r="3" fill="white" />
            </svg>
            <t-icon v-else name="extension" size="24px" />
          </div>
          <div class="plugin-info">
            <div class="plugin-heading">
              <h3 :title="plugin.pluginInfo.name">{{ plugin.pluginInfo.name }}</h3>
              <span
                class="format-badge"
                :class="{ 'native-format': !plugin.guest }"
                :style="
                  plugin.formatBadge
                    ? {
                        backgroundColor: plugin.formatBadge.backgroundColor,
                        color: plugin.formatBadge.textColor
                      }
                    : undefined
                "
                >{{ plugin.formatBadge?.label || '澜音' }}</span
              >
              <t-tag
                v-if="!plugin.guest"
                size="small"
                variant="outline"
                :title="
                  plugin.descriptor?.engines
                    ? `运行环境 v${plugin.runtime} · 内核 API ${plugin.descriptor.engines.hostApi} · ${plugin.descriptor.engines.logicRuntime}`
                    : '插件运行环境'
                "
              >
                {{ plugin.runtime === 2 ? 'v2' : plugin.runtime === 3 ? 'v3' : '未知环境' }}
              </t-tag>
              <t-tag
                v-if="!plugin.guest && plugin.descriptor?.engines?.ceruMusic"
                size="small"
                variant="light"
                title="插件要求的澜音客户端版本范围"
              >
                澜音 {{ plugin.descriptor.engines.ceruMusic }}
              </t-tag>
              <t-tag v-if="pausedSlotPlugins.has(plugin.pluginId)" theme="warning" size="small" title="连续五次组件挂载超过 50 毫秒；独立页面仍可使用">槽位已暂停</t-tag>
              <span class="version">{{ plugin.pluginInfo.version }}</span>
              <button
                v-if="getPluginUpdateEntry(plugin)"
                type="button"
                class="plugin-update-pill"
                :disabled="isPluginUpdating(plugin) || batchUpdatingPlugins"
                :title="`点击一键更新至 v${getPluginUpdateEntry(plugin)!.version}（如涉及新增权限将先弹出确认）`"
                @click="handleSingleQuickUpdate(plugin)"
              >
                可更新 v{{ getPluginUpdateEntry(plugin)!.version }}
              </button>
              <span
                v-else-if="getIncompatiblePluginUpdate(plugin)"
                class="plugin-update-pill incompatible"
                :title="getIncompatiblePluginUpdate(plugin)!.compatibility.reasons.join('；')"
              >
                新版 v{{ getIncompatiblePluginUpdate(plugin)!.entry.version }} ·
                {{
                  getIncompatiblePluginUpdate(plugin)!.compatibility.shortReason || '环境不兼容'
                }}
              </span>
            </div>
            <p
              v-if="plugin.pluginInfo.description"
              class="description"
              :title="plugin.pluginInfo.description"
            >
              {{ plugin.pluginInfo.description }}
            </p>
            <div class="plugin-meta">
              <div class="plugin-details">
                <t-tag
                  size="small"
                  variant="light"
                  :theme="plugin.loadError ? 'danger' : plugin.enabled ? 'success' : 'default'"
                >
                  {{
                    plugin.status === 'broken'
                      ? '无法加载'
                      : plugin.status === 'blocked' ? '依赖未就绪'
                      : plugin.loadError
                        ? '加载异常'
                        : plugin.enabled
                          ? '运行中'
                          : '未使用'
                  }}
                </t-tag>
                <span class="author">{{ plugin.pluginInfo.author || '未署名作者' }}</span>
                <span v-if="plugin.parentPluginName" class="plugin-dependency"
                  >依赖 {{ plugin.parentPluginName }}</span
                >
                <span v-if="isServicePlugin(plugin)">服务插件</span>
              </div>
              <div
                v-if="plugin.supportedSources && Object.keys(plugin.supportedSources).length > 0"
                class="plugin-sources"
              >
                <span
                  v-for="source in plugin.supportedSources"
                  :key="source.name"
                  class="source-tag"
                >
                  {{ source.name }}
                </span>
              </div>
            </div>
            <div v-if="plugin.loadError" class="plugin-load-error">
              <t-icon name="error-circle" /> {{ plugin.loadError }}
              <t-button v-if="plugin.status === 'blocked'" size="small" variant="text" @click="openInstallDialog">去安装依赖</t-button>
            </div>
          </div>
          <div v-if="plugin.status === 'broken'" class="plugin-actions">
            <t-button
              theme="primary"
              :disabled="Boolean(busyPluginId)"
              @click="repairPlugin(plugin)"
              >重新安装</t-button
            >
            <t-button
              theme="danger"
              variant="text"
              :disabled="Boolean(busyPluginId)"
              @click="uninstallPlugin(plugin.pluginId, plugin.pluginName)"
              >删除</t-button
            >
          </div>
          <div v-else class="plugin-actions">
            <t-button
              v-if="getPluginUpdateEntry(plugin)"
              theme="primary"
              variant="outline"
              :loading="isPluginUpdating(plugin)"
              :disabled="Boolean(busyPluginId) || batchUpdatingPlugins"
              @click="handleSingleQuickUpdate(plugin)"
            >
              <template #icon><t-icon name="arrow-up" /></template> 更新
            </t-button>
            <t-button
              class="plugin-use-button"
              :theme="plugin.enabled ? 'default' : 'primary'"
              :variant="plugin.enabled ? 'outline' : 'base'"
              :loading="busyPluginId === plugin.pluginId"
              :disabled="Boolean(busyPluginId) && busyPluginId !== plugin.pluginId"
              @click="plugin.enabled ? closePlugin(plugin) : selectPlugin(plugin)"
              >{{ plugin.enabled ? '关闭' : '使用' }}</t-button
            >
            <t-button
              theme="default"
              variant="text"
              @click="
                plugin.guest
                  ? openGuestPermissions(plugin.parentPluginId!, plugin.guest)
                  : openPermissionsDialog(plugin)
              "
              >权限</t-button
            >
            <t-button
              v-if="plugin.enabled && getPluginConfiguration(plugin)"
              theme="default"
              variant="text"
              :title="getPluginConfiguration(plugin)?.title"
              @click="openPluginConfiguration(plugin)"
            >
              <template #icon><t-icon name="setting" /></template> 配置
            </t-button>
            <t-button
              v-if="plugin.enabled && isServicePlugin(plugin)"
              theme="default"
              variant="outline"
              @click.stop="openImportDialog(plugin)"
            >
              <template #icon><t-icon name="download" /></template> 导入歌单
            </t-button>
            <t-tag v-if="!plugin.guest && plugin.descriptor?.trusted" theme="danger" variant="light">完全信任</t-tag>
            <t-dropdown trigger="click">
              <t-button theme="default" variant="text" shape="square" aria-label="更多插件操作">
                <template #icon><t-icon name="ellipsis" /></template>
              </t-button>
              <t-dropdown-menu>
                <t-dropdown-item v-if="!plugin.guest && plugin.descriptor?.trusted" @click="openTrustedDetails(plugin)">完全信任详情</t-dropdown-item>
                <t-dropdown-item
                  @click="
                    viewPluginLogs(plugin.parentPluginId || plugin.pluginId, plugin.pluginInfo.name)
                  "
                  >查看日志</t-dropdown-item
                >
                <t-dropdown-item
                  v-for="page in plugin.enabled
                    ? (plugin.descriptor?.pages.filter(
                        (page) =>
                          page.mount === 'settings' &&
                          isPluginPageVisible(page) &&
                          page.view !== getPluginConfiguration(plugin)?.view
                      ) || [])
                    : []"
                  :key="page.id"
                  @click="openPluginConfigurationPage(plugin.pluginId, page)"
                  >{{ page.title }}</t-dropdown-item
                >
                <t-dropdown-item
                  v-if="plugin.enabled && isServicePlugin(plugin)"
                  @click="openConfigDialog(plugin)"
                  >插件配置</t-dropdown-item
                >
                <t-dropdown-item
                  theme="error"
                  @click="
                    plugin.guest
                      ? removeGuest(plugin.parentPluginId!, plugin.guest)
                      : uninstallPlugin(plugin.pluginId, plugin.pluginInfo.name)
                  "
                  >卸载插件</t-dropdown-item
                >
              </t-dropdown-menu>
            </t-dropdown>
          </div>
          </div>
        </TransitionGroup>
      </div>

      <t-dialog v-model:visible="trustedVisible" header="⚠ 此插件需要完全信任" width="560px" attach="body" :footer="false" :close-on-overlay-click="false">
        <PluginTrustedDetails v-if="trustedDetail" :detail="trustedDetail" />
        <p v-if="trustedDetail">状态：{{ trustedDetail.granted ? '已同意完全信任' : '未授权，仅可使用受限部分（如支持）' }}</p>
        <t-button v-if="trustedDetail?.granted" theme="danger" :loading="trustedBusy" @click="changeTrusted(false)">撤销完全信任</t-button>
        <t-button v-else theme="danger" :loading="trustedBusy" :disabled="!trustedDetail?.publisherIdentity" @click="changeTrusted(true)">开启完全信任…</t-button>
      </t-dialog>

      <!-- 插件日志弹窗 -->
      <t-dialog
        v-model:visible="logDialogVisible"
        placement="center"
        :close-btn="false"
        :footer="false"
        attach="body"
        :width="effectiveLogDialogWidth"
        :dialog-style="effectiveLogDialogStyle"
        :dialog-class-name="logDialogClassName"
      >
        <template #header>
          <div class="log-dialog-header" @dblclick="toggleLogMaximize">
            <div class="log-title">
              <i class="iconfont icon-terminal"></i>
              <span class="log-title-name">{{ currentLogPluginName }} - 插件日志</span>
              <span class="log-count-pill">
                {{
                  logCategoryFilter !== 'all' || logSearchQuery.trim()
                    ? `${filteredLogs.length} / ${parsedLogs.length} 条`
                    : `${parsedLogs.length} 条`
                }}
              </span>
            </div>
            <div class="log-actions">
              <t-button
                size="small"
                variant="outline"
                theme="default"
                ghost
                :disabled="logsLoading"
                @click.stop="refreshLogs"
              >
                刷新
              </t-button>
              <t-button
                size="small"
                variant="outline"
                theme="default"
                ghost
                :disabled="logsLoading || filteredLogs.length === 0"
                @click.stop="copyLogs"
              >
                复制
              </t-button>
              <t-button
                size="small"
                variant="outline"
                theme="primary"
                ghost
                :disabled="logsLoading || logs.length === 0"
                @click.stop="exportLogs"
              >
                导出
              </t-button>
            </div>
            <div class="mac-controls">
              <div
                class="mac-button close"
                title="关闭"
                @click="logDialogVisible = false"
              ></div>
              <div
                class="mac-button minimize"
                title="折叠运行状态"
                @click="diagnosticsExpanded = false"
              ></div>
              <div
                class="mac-button maximize"
                :title="logDialogMaximized ? '还原窗口大小' : '最大化日志窗口'"
                @click="toggleLogMaximize"
              ></div>
            </div>
          </div>
        </template>

        <template #body>
          <div
            v-if="diagnostics"
            class="runtime-diagnostics"
            :class="{ 'is-open': diagnosticsExpanded }"
          >
            <button
              type="button"
              class="diag-summary"
              :aria-expanded="diagnosticsExpanded"
              @click="diagnosticsExpanded = !diagnosticsExpanded"
            >
              <span class="diag-caret" aria-hidden="true">▸</span>
              <span class="diag-label">运行状态</span>
              <span class="diag-pill">{{ diagnostics.guests.length }} 个子插件</span>
              <span class="diag-pill">最近 {{ diagnostics.calls.length }} 次调用</span>
            </button>
            <div class="diag-collapse" :aria-hidden="!diagnosticsExpanded">
              <div class="diag-collapse-inner">
                <div class="diag-body">
                  <div v-for="guest in diagnostics.guests" :key="guest.id" class="diag-row">
                    <span class="diag-tag">{{ guest.state }}</span>
                    <span>{{ guest.name }}</span>
                    <span v-if="guest.error" class="diag-err">{{ guest.error }}</span>
                  </div>
                  <div v-for="(call, index) in diagnostics.calls" :key="index" class="diag-row">
                    <span class="diag-time">{{ formatTime(new Date(call.time)) }}</span>
                    <span class="diag-method">{{ call.method }}</span>
                    <span v-if="call.origin" class="diag-origin">{{ call.origin }}</span>
                  </div>
                  <p v-if="!diagnostics.calls.length && !diagnostics.guests.length" class="diag-empty">
                    本次运行暂无调用记录
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div class="console-container">
            <div class="console-header">
              <div class="console-info">
                <span class="console-prompt">$</span>
                <span class="console-path">~/plugins/{{ currentLogPluginName }}</span>
              </div>

              <div class="console-controls">
                <div class="plog-filter-tabs" role="tablist" aria-label="日志分类筛选">
                  <button
                    v-for="tab in logFilterTabs"
                    :key="tab.key"
                    type="button"
                    class="plog-filter-tab"
                    :class="{
                      'is-active': logCategoryFilter === tab.key,
                      'has-alert': tab.key === 'error' && tab.count > 0
                    }"
                    @click="logCategoryFilter = tab.key"
                  >
                    <span>{{ tab.label }}</span>
                    <span v-if="tab.count > 0" class="plog-tab-count">{{ tab.count }}</span>
                  </button>
                </div>

                <div class="plog-search-box" :class="{ 'has-value': Boolean(logSearchQuery) }">
                  <svg class="plog-search-icon" viewBox="0 0 24 24" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <input
                    v-model="logSearchQuery"
                    type="text"
                    class="plog-search-input"
                    placeholder="搜索方法、URL 或 #ID..."
                  />
                  <button
                    v-if="logSearchQuery"
                    type="button"
                    class="plog-search-clear"
                    title="清空搜索"
                    @click="logSearchQuery = ''"
                  >
                    ×
                  </button>
                </div>
              </div>
            </div>

            <div class="plog-viewport-wrap">
              <div
                ref="logContentRef"
                class="plog-viewport"
                :class="{
                  'is-centered': logsLoading || Boolean(logsError) || filteredLogs.length === 0
                }"
                @scroll="handleLogScroll"
              >
                <div v-if="logsLoading" class="plog-state">
                  <div class="plog-spinner"></div>
                  <span>正在加载日志...</span>
                </div>
                <div v-else-if="logsError" class="plog-error-banner">
                  <span class="plog-error-badge">ERROR</span>
                  <span>加载日志失败：{{ logsError }}</span>
                </div>
                <div v-else-if="logs.length === 0" class="plog-state">
                  <span class="empty-icon">📝</span>
                  <span>暂无日志记录</span>
                </div>
                <div v-else-if="filteredLogs.length === 0" class="plog-state">
                  <span>未找到匹配的日志条目</span>
                  <button type="button" class="plog-reset-filter-btn" @click="resetLogFilters">
                    清除筛选条件
                  </button>
                </div>
                <div v-else class="plog-rows">
                  <div
                    v-for="entry in filteredLogs"
                    :key="entry.key"
                    class="plog-row"
                    :class="[
                      logLevelClass(entry.level),
                      `is-cat-${entry.decorated.category}`,
                      {
                        'is-group': entry.isGroup,
                        'is-collapsed': entry.isGroup && collapsedGroups.has(entry.key),
                        'is-req-focused': Boolean(
                          activeRequestFilter && entry.decorated.reqId === activeRequestFilter
                        )
                      }
                    ]"
                    :style="{ paddingLeft: 10 + entry.depth * 16 + 'px' }"
                    @click="entry.isGroup && toggleGroup(entry.key)"
                  >
                    <span class="plog-ts">{{ formatLogTime(entry.t) }}</span>

                    <span class="plog-cat-badge" :class="`tone-${entry.decorated.badgeTone}`">
                      {{ entry.decorated.badge }}
                    </span>

                    <span v-if="entry.isGroup" class="plog-group-caret">
                      {{ collapsedGroups.has(entry.key) ? '▸' : '▾' }}
                    </span>

                    <button
                      v-if="entry.decorated.reqId"
                      type="button"
                      class="plog-req-chip"
                      :class="{ 'is-active': logSearchQuery.trim() === entry.decorated.reqId }"
                      :title="`请求 / 实例 ID: ${entry.decorated.reqId}（点击筛选追踪）`"
                      @click.stop="toggleRequestIdFilter(entry.decorated.reqId)"
                    >
                      {{ entry.decorated.shortReqId }}
                    </button>

                    <div class="plog-main">
                      <span v-if="entry.decorated.httpMethod" class="plog-http-verb">
                        {{ entry.decorated.httpMethod }}
                      </span>

                      <template v-if="entry.decorated.urlHost">
                        <span class="plog-url-host" :title="entry.message">{{ entry.decorated.urlHost }}</span><span class="plog-url-path" :title="entry.message">{{ entry.decorated.urlPath }}</span>
                      </template>
                      <span v-else class="plog-primary-text">{{ entry.decorated.primary }}</span>

                      <span v-if="entry.decorated.secondary" class="plog-secondary-text">
                        {{ entry.decorated.secondary }}
                      </span>

                      <span
                        v-for="(chip, cIdx) in entry.decorated.metaChips"
                        :key="cIdx"
                        class="plog-meta-chip"
                      >
                        {{ chip }}
                      </span>
                    </div>

                    <div
                      v-if="entry.decorated.statusText || entry.decorated.elapsedMs !== null"
                      class="plog-right-meta"
                    >
                      <span
                        v-if="entry.decorated.statusText"
                        class="plog-status-pill"
                        :class="`tone-${entry.decorated.statusTone}`"
                      >
                        {{ entry.decorated.statusText }}
                      </span>
                      <span
                        v-if="entry.decorated.elapsedMs !== null"
                        class="plog-duration-pill"
                        :class="{
                          'is-slow':
                            entry.decorated.elapsedMs >= 800 && entry.decorated.elapsedMs < 2500,
                          'is-very-slow': entry.decorated.elapsedMs >= 2500
                        }"
                      >
                        {{ entry.decorated.elapsedMs }} ms
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <button
                v-if="showScrollToBottom && filteredLogs.length > 0"
                type="button"
                class="plog-scroll-bottom-btn"
                @click="scrollToLogBottom"
              >
                <span>最新日志</span>
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <polyline points="19 12 12 19 5 12" />
                </svg>
              </button>
            </div>
          </div>

          <!-- 自由拖拽缩放边缘与角落手柄 -->
          <template v-if="!logDialogMaximized">
            <div
              class="plog-resize-handle is-right"
              @pointerdown="startLogDialogResize($event, 'e')"
            ></div>
            <div
              class="plog-resize-handle is-left"
              @pointerdown="startLogDialogResize($event, 'w')"
            ></div>
            <div
              class="plog-resize-handle is-bottom"
              @pointerdown="startLogDialogResize($event, 's')"
            ></div>
            <div
              class="plog-resize-handle is-sw"
              @pointerdown="startLogDialogResize($event, 'sw')"
            ></div>
            <div
              class="plog-resize-handle is-se"
              title="拖拽调整窗口大小"
              @pointerdown="startLogDialogResize($event, 'se')"
            >
              <span class="plog-resize-grip" aria-hidden="true"></span>
            </div>
          </template>
        </template>
      </t-dialog>

      <!-- 服务插件配置对话框 -->
      <t-dialog
        v-model:visible="configDialogVisible"
        :close-btn="true"
        attach="body"
        width="500px"
        :on-confirm="savePluginConfig"
        confirm-btn="保存"
        cancel-btn="取消"
      >
        <template #header>{{ configPluginName }} - 配置</template>
        <template #body>
          <div class="config-form">
            <div v-for="field in configSchema" :key="field.key" class="config-field">
              <label class="config-label">
                {{ field.label }}
                <span v-if="field.required" class="required-mark">*</span>
              </label>
              <t-input
                v-if="field.type === 'text'"
                v-model="configValues[field.key]"
                :placeholder="field.placeholder || ''"
                size="medium"
              />
              <t-input
                v-else-if="field.type === 'password'"
                v-model="configValues[field.key]"
                type="password"
                :placeholder="field.placeholder || ''"
                size="medium"
              />
              <t-input-number
                v-else-if="field.type === 'number'"
                v-model="configValues[field.key]"
                :placeholder="field.placeholder || ''"
                size="medium"
                style="width: 100%"
              />
              <t-select
                v-else-if="field.type === 'select'"
                v-model="configValues[field.key]"
                :placeholder="field.placeholder || '请选择'"
                size="medium"
              >
                <t-option
                  v-for="opt in field.options"
                  :key="opt.value"
                  :value="opt.value"
                  :label="opt.label"
                />
              </t-select>
            </div>

            <div class="config-test">
              <t-button
                theme="default"
                size="small"
                :loading="configTesting"
                @click="testPluginConnection"
              >
                测试连接
              </t-button>
              <span
                v-if="configTestResult"
                class="test-result"
                :class="{ success: configTestResult.success, fail: !configTestResult.success }"
              >
                {{ configTestResult.message }}
              </span>
            </div>
          </div>
        </template>
      </t-dialog>

      <t-dialog
        v-model:visible="permissionsDialogVisible"
        :close-btn="true"
        attach="body"
        dialog-class-name="ceru-permission-dialog"
        placement="center"
        width="min(560px, calc(100vw - 32px))"
        :prevent-scroll-through="true"
        :on-confirm="savePluginPermissionGrants"
        confirm-btn="保存授权"
        cancel-btn="取消"
      >
        <template #header>{{ permissionsPluginName }} - 权限管理</template>
        <template #body>
          <div v-if="permissionGroups.length" class="permission-list">
            <div v-for="group in permissionGroups" :key="group.id" class="permission-item">
              <div class="permission-copy">
                <span class="permission-title">{{ group.title }}</span>
                <p class="permission-reason">{{ group.description }}</p>
                <p
                  v-if="group.id === 'ai'"
                  class="permission-reason"
                  style="margin-top: 6px; padding: 6px 10px; border-radius: 8px; background: rgba(255, 149, 0, 0.11); border: 1px solid rgba(255, 149, 0, 0.28); color: #c96a00; font-size: 12px; line-height: 1.55;"
                >
                  费用提示：开启后该插件可调用你在澜音配置的 AI 服务，可能消耗 Token 额度并产生接口调用费用，请仔细甄别插件来源与用途。
                </p>
              </div>
              <t-switch
                :aria-label="group.title"
                :value="group.keys.every((key) => permissionSelection.includes(key))"
                @change="(value) => togglePermissionGroup(group.keys, Boolean(value))"
              />
            </div>
          </div>
          <t-empty v-else description="该插件没有声明权限" />
          <PluginHookActivity
              v-if="permissionsDialogVisible && !permissionsGuestId && permissionsManifestId && permissionItems.some(item => item.name && ['player.intercept','navigation.intercept','account.intercept','search.intercept','library.intercept','window.intercept','lyrics.intercept','downloads.intercept','sharing.intercept','links.intercept','notifications.intercept'].includes(item.name))"
            :key="permissionsManifestId" :plugin-id="permissionsManifestId"
          />
        </template>
      </t-dialog>

      <!-- 导入歌单 -->
      <ImportPlaylist
        v-model:visible="importDialogVisible"
        :plugin-id="importPluginId"
        :plugin-name="importPluginName"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { pluginInstallErrorMessage } from '@renderer/services/pluginInstallError'
import { desktopBridge } from '@renderer/services/desktopBridge'
import PluginManagerSettings from './PluginManagerSettings.vue'
import './pluginPermissionDialog.css'
import PluginHookActivity from './PluginHookActivity.vue'
import { pausedSlotPlugins } from '@renderer/services/pluginSlotPolicy'
import { ref, onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick, toRaw, computed } from 'vue'
import PluginTrustedDetails from '../PluginTrustedDetails.vue'
import { PERMISSION_GROUPS, permissionGroup } from '@shiqianjiang/ceru-plugin-sdk/permissions'
import { pluginContributions, isPluginPageVisible } from '@renderer/services/pluginState'
import { refreshPluginContributions } from '@renderer/services/pluginState'
import type { GuestInfo } from '@shiqianjiang/ceru-plugin-sdk'
import { DialogPlugin } from 'tdesign-vue-next'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import ImportPlaylist from '@renderer/components/ServicePlugin/ImportPlaylist.vue'
import {
  batchUpdatingPlugins,
  incompatibleUpdatesById,
  quickUpdateAllPlugins,
  quickUpdatePlugin,
  syncInstalledMarketInventory,
  syncMarketCatalog,
  updatableById,
  updatablePlugins,
  updatingPluginIds
} from '@renderer/services/pluginMarketUpdates'

interface PluginSource {
  name: string
  type: string
  qualitys: string[]
}

interface PluginInfo {
  name: string
  version: string
  author: string
  description?: string
}

interface PluginConfigField {
  key: string
  label: string
  type: 'text' | 'password' | 'number' | 'select'
  required?: boolean
  default?: any
  placeholder?: string
  options?: { label: string; value: any }[]
}

interface Plugin {
  runtime?: 2 | 3 | 'unknown'
  status?: 'installed' | 'broken' | 'blocked'
  descriptor?: import('@common/pluginDescriptor').PluginDescriptor
  pluginId: string
  pluginName: string
  pluginInfo: PluginInfo
  supportedSources: { [key: string]: PluginSource }
  pluginType?: 'music-source' | 'service'
  disabled?: boolean
  enabled?: boolean
  loadError?: string
  guest?: GuestInfo
  parentPluginId?: string
  parentPluginName?: string
  formatBadge?: { label: string; backgroundColor: string; textColor: string }
}

// 定义API返回结果的接口
interface ApiResult {
  error?: string
  pluginInfo?: PluginInfo
  [key: string]: any
}

const plugins = ref<Plugin[]>(
  pluginContributions.value.map(({ pluginId, descriptor, enabled }) => ({
    enabled,
    pluginId,
    runtime: descriptor.runtime,
    pluginName: descriptor.name,
    pluginInfo: {
      name: descriptor.name,
      version: descriptor.version,
      author: descriptor.author || '',
      description: descriptor.description
    },
    descriptor,
    supportedSources: Object.fromEntries(
      (descriptor.providers || []).map((provider: any) => [
        provider.id,
        { name: provider.name, qualitys: provider.qualities || [] }
      ])
    )
  }))
)
const loading = ref(!plugins.value.length)
const listViewport = ref<HTMLElement>()
let listScrollTop = 0
let listActive = true
let inventoryDirty = false
let inventoryTimer: ReturnType<typeof setTimeout> | undefined
let stopInventoryChanges: (() => void) | undefined
function scheduleInventoryRefresh() {
  inventoryDirty = true
  if (!listActive || inventoryTimer !== undefined) return
  inventoryTimer = setTimeout(() => {
    inventoryTimer = undefined
    if (!listActive) return
    inventoryDirty = false
    void getPlugins()
  }, 0)
}
function rememberListScroll() {
  if (listActive) listScrollTop = listViewport.value?.scrollTop ?? 0
}
onDeactivated(() => {
  listActive = false
})
onActivated(async () => {
  listActive = false
  await nextTick()
  if (listViewport.value) listViewport.value.scrollTop = listScrollTop
  listActive = true
  if (inventoryDirty) scheduleInventoryRefresh()
})
const showManagerSettings = ref(false)
onDeactivated(() => { showManagerSettings.value = false })
const busyPluginId = ref('')
const pluginSearch = ref('')
const pluginFilter = ref<'all' | 'enabled' | 'disabled'>('all')
function clearPluginFilters() {
  pluginSearch.value = ''
  pluginFilter.value = 'all'
}
const enabledPluginCount = computed(
  () => listedPlugins.value.filter((plugin) => plugin.enabled).length
)
const disabledPluginCount = computed(() => listedPlugins.value.length - enabledPluginCount.value)
const filteredPlugins = computed(() => {
  const query = pluginSearch.value.trim().toLowerCase()
  return listedPlugins.value.filter((plugin) => {
    if (pluginFilter.value === 'enabled' && !plugin.enabled) return false
    if (pluginFilter.value === 'disabled' && plugin.enabled) return false
    if (!query) return true
    const text = [
      plugin.pluginInfo.name,
      plugin.pluginInfo.author,
      plugin.pluginInfo.description,
      ...Object.values(plugin.supportedSources || {}).map((source: any) => source.name)
    ]
      .join(' ')
      .toLowerCase()
    return text.includes(query)
  })
})
const error = ref<string | null>(null)
const importMethodDialog = ref(false)
const type = ref<'lx' | 'cr'>('cr')
const importFormat = ref('ceru')
const guestLists = ref<Record<string, GuestInfo[]>>({})
const listedPlugins = computed<Plugin[]>(() =>
  plugins.value.flatMap((parent) => [
    parent,
    ...(guestLists.value[parent.pluginId] || []).map((guest) => ({
      pluginId: `${parent.pluginId}:guest:${guest.id}`,
      pluginName: guest.name,
      pluginInfo: {
        name: guest.name,
        version: guest.version,
        author: guest.author || '',
        description: '提供歌曲播放地址，搜索、歌单和歌词由兼容环境提供。'
      },
      guest,
      parentPluginId: parent.pluginId,
      parentPluginName: parent.pluginInfo.name,
      formatBadge: guestFormatBadge(parent, guest),
      enabled: Boolean(parent.enabled && guest.selected && guest.state !== 'error'),
      loadError: guest.error,
      supportedSources: Object.fromEntries(
        guest.providers.map((provider) => [
          provider.id,
          {
            name: provider.name,
            type: 'music',
            qualitys: provider.qualities
          }
        ])
      )
    }))
  ])
)
function guestFormatBadge(plugin: Plugin, guest: GuestInfo) {
  const adapter = plugin.descriptor?.guestAdapters?.find((item) => item.id === guest.adapterId)
  return (
    adapter?.badge ?? {
      label: adapter?.format || '子插件',
      backgroundColor: '#64748b',
      textColor: '#ffffff'
    }
  )
}
const guestAdapters = computed(() =>
  pluginContributions.value
    .filter((item) => item.enabled)
    .flatMap(({ pluginId, descriptor }) =>
      (descriptor.guestAdapters || []).map((adapter: any) => ({
        pluginId,
        adapterId: adapter.id,
        label: adapter.title || adapter.format,
        value: pluginId + ':' + adapter.id
      }))
    )
)
const importFormats = computed(() => [
  { label: '澜音插件', value: 'ceru' },
  ...guestAdapters.value.map((item) => ({ label: item.label, value: item.value }))
])
const trustedVisible = ref(false)
const trustedDetail = ref<any>(null)
const trustedOwner = ref('')
const trustedBusy = ref(false)
async function openTrustedDetails(plugin: Plugin) {
  try {
    trustedOwner.value = plugin.pluginId
    trustedDetail.value = await desktopBridge.electron.ipcRenderer.invoke('plugin:trusted-detail', plugin.pluginId)
    trustedVisible.value = true
  } catch (error: any) { MessagePlugin.error(error.message || '读取完全信任详情失败') }
}
async function changeTrusted(allowed: boolean) {
  trustedBusy.value = true
  // Close the details overlay while the shared host confirmation is displayed.
  trustedVisible.value = false
  try {
    trustedDetail.value = await desktopBridge.electron.ipcRenderer.invoke('plugin:trusted-set-consent', trustedOwner.value, allowed)
    await getPlugins()
  } catch (error: any) { MessagePlugin.error(error.message || '修改完全信任授权失败') }
  finally { trustedBusy.value = false; trustedVisible.value = true }
}

const permissionsGuestId = ref<string | null>(null)
const importMethod = ref<'local' | 'online'>('local')
const onlineUrl = ref('')

// 日志相关状态
const LOG_DIALOG_SIZE_KEY = 'ceru:plugin-log-dialog-size'
function loadSavedLogDialogSize(): { width: number; height: number } | null {
  try {
    const raw = localStorage.getItem(LOG_DIALOG_SIZE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      parsed.width >= 680 &&
      parsed.height >= 440
    ) {
      return parsed
    }
  } catch {
    /* ignore */
  }
  return null
}

const logDialogVisible = ref(false)
const logDialogMaximized = ref(false)
const logDialogResizing = ref(false)
const customLogDialogSize = ref<{ width: number; height: number } | null>(loadSavedLogDialogSize())

const effectiveLogDialogWidth = computed(() => {
  if (logDialogMaximized.value) return 'calc(100vw - 32px)'
  if (customLogDialogSize.value) {
    return `min(${Math.round(customLogDialogSize.value.width)}px, calc(100vw - 32px))`
  }
  return 'min(1360px, 86vw, calc(100vw - 56px))'
})

const effectiveLogDialogStyle = computed(() => {
  if (logDialogMaximized.value) {
    return {
      height: 'calc(100dvh - 32px)',
      maxHeight: 'calc(100dvh - 32px)'
    }
  }
  if (customLogDialogSize.value) {
    return {
      height: `min(${Math.round(customLogDialogSize.value.height)}px, calc(100dvh - 32px))`,
      maxHeight: 'calc(100dvh - 32px)'
    }
  }
  return {
    height: 'min(85vh, 960px)',
    maxHeight: 'calc(100dvh - 52px)'
  }
})

const logDialogClassName = computed(() =>
  [
    'ceru-plugin-log-dialog',
    logDialogMaximized.value ? 'is-maximized' : '',
    logDialogResizing.value ? 'is-resizing' : ''
  ]
    .filter(Boolean)
    .join(' ')
)

function toggleLogMaximize() {
  logDialogMaximized.value = !logDialogMaximized.value
}

function startLogDialogResize(e: PointerEvent, dir: 'e' | 'w' | 's' | 'se' | 'sw') {
  if (e.button !== 0 || logDialogMaximized.value) return
  const dialogEl = (e.currentTarget as HTMLElement | null)?.closest('.t-dialog') as HTMLElement | null
  if (!dialogEl) return

  e.preventDefault()
  e.stopPropagation()

  const rect = dialogEl.getBoundingClientRect()
  const startX = e.clientX
  const startY = e.clientY
  const startW = rect.width
  const startH = rect.height
  logDialogResizing.value = true

  const onMove = (ev: PointerEvent) => {
    const dx = ev.clientX - startX
    const dy = ev.clientY - startY
    const maxW = Math.max(680, window.innerWidth - 32)
    const maxH = Math.max(440, window.innerHeight - 32)
    let nextW = startW
    let nextH = startH
    // 居中布局下左右对称缩放（×2 保证鼠标紧贴拖拽边缘）
    if (dir === 'e' || dir === 'se') {
      nextW = Math.min(maxW, Math.max(680, startW + dx * 2))
    } else if (dir === 'w' || dir === 'sw') {
      nextW = Math.min(maxW, Math.max(680, startW - dx * 2))
    }
    if (dir === 's' || dir === 'se' || dir === 'sw') {
      nextH = Math.min(maxH, Math.max(440, startH + dy * 2))
    }
    customLogDialogSize.value = { width: Math.round(nextW), height: Math.round(nextH) }
  }

  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    logDialogResizing.value = false
    if (customLogDialogSize.value) {
      try {
        localStorage.setItem(LOG_DIALOG_SIZE_KEY, JSON.stringify(customLogDialogSize.value))
      } catch {
        /* ignore */
      }
    }
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}
const currentLogPluginId = ref('')
const diagnostics = ref<{ guests: GuestInfo[]; calls: { time: number; method: string; origin?: string }[] }>()
const diagnosticsExpanded = ref(false)
const currentLogPluginName = ref('')
/** 原始日志行（NDJSON 字符串或旧版纯文本）。 */
const logs = ref<string[]>([])
const logsLoading = ref(false)
const logsError = ref<string | null>(null)
const logContentRef = ref<HTMLElement | null>(null)
type LogCategoryFilter = 'all' | 'call' | 'http' | 'rpc' | 'error'
const logCategoryFilter = ref<LogCategoryFilter>('all')
const logSearchQuery = ref('')
const showScrollToBottom = ref(false)

/** 后端写入的日志级别。 */
type PluginLogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'group' | 'groupEnd'

interface DecoratedLogTokens {
  category: 'call' | 'http' | 'rpc' | 'plugin' | 'error' | 'general'
  badge: string
  badgeTone: 'teal' | 'blue' | 'slate' | 'indigo' | 'amber' | 'red' | 'neutral'
  reqId: string
  shortReqId: string
  httpMethod: string
  urlHost: string
  urlPath: string
  primary: string
  secondary: string
  metaChips: string[]
  statusText: string
  statusTone: 'ok' | 'pending' | 'warn' | 'err' | 'neutral'
  elapsedMs: number | null
  isAnomaly: boolean
}

/** 解析后的日志条目（前端渲染单元）。 */
interface ParsedLogEntry {
  /** epoch ms；旧格式行没有真实时间时为 null。 */
  t: number | null
  /** 真实级别。 */
  level: PluginLogLevel
  /** 消息文本。 */
  message: string
  /** group 嵌套深度（>=0）。groupEnd 自身不显示。 */
  depth: number
  /** 标记当前条目是否为分组头（可点击折叠）。 */
  isGroup: boolean
  /** 仅 group 项使用：对应 groupEnd 在原数组中的索引（用于跳过被折叠的条目）。 */
  groupEndIndex?: number
  /** 渲染稳定 key — 索引足以保证局部刷新。 */
  key: number
  /** 结构化展示分词信息 */
  decorated: DecoratedLogTokens
}

/** 已折叠的 group 头索引集合。 */
const collapsedGroups = ref<Set<number>>(new Set())

// 服务插件配置相关
const configDialogVisible = ref(false)
const configPluginId = ref('')
const configPluginName = ref('')
const configSchema = ref<PluginConfigField[]>([])
const configValues = ref<Record<string, any>>({})
const configSaving = ref(false)
const configTesting = ref(false)
const configTestResult = ref<{ success: boolean; message: string } | null>(null)
const permissionsDialogVisible = ref(false)
const permissionsPluginId = ref('')
const permissionsManifestId = ref('')
const permissionsPluginName = ref('')
const permissionItems = ref<{ key: string; name?: string; reason?: string }[]>([])
const permissionSelection = ref<string[]>([])
const permissionGroups = computed(() => {
  const groups = new Map<
    string,
    { id: string; title: string; description: string; keys: string[] }
  >()
  for (const item of permissionItems.value) {
    if (item.name === 'runtime.trusted') continue
    const id = permissionGroup(item.name as any) || item.key
    const group = groups.get(id) || {
      id,
      title: PERMISSION_GROUPS[id]?.title || '插件扩展能力',
      description: '',
      keys: [] as string[]
    }
    group.keys.push(item.key)
    if (!group.description) group.description = item.reason || ''
    groups.set(id, group)
  }
  return [...groups.values()]
})
function togglePermissionGroup(keys: string[], allowed: boolean) {
  permissionSelection.value = allowed
    ? [...new Set([...permissionSelection.value, ...keys])]
    : permissionSelection.value.filter((key) => !keys.includes(key))
}

// 导入歌单相关
const importDialogVisible = ref(false)
const importPluginId = ref('')
const importPluginName = ref('')

// 获取store实例
const localUserStore = LocalUserDetailStore()
const emit = defineEmits<{
  (e: 'open-extension', key: string): void
  (e: 'open-market'): void
}>()

function pluginManifestId(plugin: Plugin): string | undefined {
  if (plugin.guest) return undefined
  return plugin.descriptor?.id || (plugin.pluginInfo as any)?.id
}

function getPluginUpdateEntry(plugin: Plugin) {
  const id = pluginManifestId(plugin)
  return id ? updatableById.value[id] : undefined
}

function getIncompatiblePluginUpdate(plugin: Plugin) {
  const id = pluginManifestId(plugin)
  return id ? incompatibleUpdatesById.value[id] : undefined
}

function isPluginUpdating(plugin: Plugin): boolean {
  const id = pluginManifestId(plugin)
  return Boolean(id && updatingPluginIds.value.has(id))
}

async function handleSingleQuickUpdate(plugin: Plugin) {
  const entry = getPluginUpdateEntry(plugin)
  if (!entry) return
  const outcome = await quickUpdatePlugin(entry)
  if (outcome === 'updated') {
    await getPlugins()
  }
}

async function handleBatchQuickUpdate() {
  await quickUpdateAllPlugins()
  await getPlugins()
}
const openPluginSettings = (pluginId: string, view: string) =>
  desktopBridge.api.plugins.openSurface(pluginId, view)

function openPluginConfigurationPage(pluginId: string, page: { id: string; view: string }) {
  const descriptor = plugins.value.find((item) => item.pluginId === pluginId)?.descriptor
  const view = descriptor?.views?.find((item: any) => item.id === page.view)
  if (view?.presentation?.kind === 'drawer' || view?.presentation?.kind === 'modal') {
    return openPluginSettings(pluginId, page.view)
  }
  emit('open-extension', JSON.stringify([pluginId, page.id]))
  return undefined
}

function getPluginConfiguration(
  plugin: Plugin
): { title: string; view: string; pageId?: string } | undefined {
  const descriptor = plugin.descriptor
  const settingsPage = descriptor?.pages.find(
    (page) => page.mount === 'settings' && isPluginPageVisible(page)
  )
  if (settingsPage?.view) {
    return { title: settingsPage.title, view: settingsPage.view, pageId: settingsPage.id }
  }
  const command = descriptor?.actions?.find((item: any) =>
    descriptor.views?.some((surface: any) => surface.id === item.view)
  )
  return command?.view ? { title: command.title, view: command.view } : undefined
}
function openPluginConfiguration(plugin: Plugin) {
  const configuration = getPluginConfiguration(plugin)
  if (!configuration) return undefined
  if (configuration.pageId) {
    return openPluginConfigurationPage(plugin.pluginId, {
      id: configuration.pageId,
      view: configuration.view
    })
  }
  return openPluginSettings(plugin.pluginId, configuration.view)
}

// 检查插件是否被选中
// 选择插件
function syncAfterPluginChange() {
  // Updating the inventory and routing is background work, not part of the
  // clicked button's runtime transition (another plugin may be awaiting permission).
  void getPlugins()
  void refreshPluginContributions(true).catch((error) => {
    console.warn('刷新插件贡献失败:', error)
    MessagePlugin.warning('插件状态已改变，部分界面刷新失败，请点击刷新重试')
  })
}

async function selectPlugin(plugin: Plugin) {
  if (plugin.guest) return useGuest(plugin.parentPluginId!, plugin.guest.id, plugin.pluginId)
  if (busyPluginId.value) return
  busyPluginId.value = plugin.pluginId
  try {
    const activation = await desktopBridge.api.plugins.setActive(plugin.pluginId)
    if (activation?.error) throw new Error(activation.error)
    plugin.enabled = true
    plugin.disabled = false
    // Enabling adds available implementations. Only explicit routing settings change owners.
    // The contribution refresh fills new platforms and preserves existing selections.
    syncAfterPluginChange()
    MessagePlugin.success(`已使用 ${plugin.pluginInfo.name}`)
    if (activation?.viewError)
      MessagePlugin.warning(`插件已启用，配置页打开失败：${activation.viewError}`)
  } catch (error: any) {
    MessagePlugin.error(error.message || '启动插件失败')
  } finally {
    busyPluginId.value = ''
  }
}

// 获取已安装的插件列表
let inventoryRequest = 0
async function getPlugins() {
  const request = ++inventoryRequest
  loading.value = !plugins.value.length
  error.value = null

  try {
    const result = await desktopBridge.api.plugins.loadAllPlugins()
    if (request !== inventoryRequest) return
    console.log(result)
    // 检查返回结果是否有错误
    if (result && typeof result === 'object' && 'error' in result) {
      console.error('获取插件列表失败:', result.error)
      error.value = `加载插件失败: ${result.error}`
      plugins.value = []
    } else if (Array.isArray(result)) {
      const records = await Promise.all(
        result.map(
          async (plugin: Plugin) =>
            [
              plugin.pluginId,
              plugin.descriptor?.guestAdapters?.length
                ? await desktopBridge.api.plugins.guestList(plugin.pluginId)
                : []
            ] as const
        )
      )
      if (request !== inventoryRequest) return
      guestLists.value = Object.fromEntries(records)
      plugins.value = result
      console.log('插件列表加载完成', result)
    } else {
      // 处理意外的返回格式
      console.error('插件列表格式不正确:', result)
      plugins.value = []
      error.value = '插件数据格式不正确'
    }
  } catch (err: any) {
    if (request !== inventoryRequest) return
    console.error('获取插件列表失败:', err)
    error.value = err?.message || '未知错误'
    plugins.value = []
  } finally {
    if (request === inventoryRequest) loading.value = false
  }
}

async function openPermissionsDialog(plugin: Plugin) {
  permissionsGuestId.value = null
  permissionsPluginId.value = plugin.pluginId
  permissionsPluginName.value = plugin.pluginInfo.name
  try {
    const [manifestResult, grantedResult] = await Promise.all([
      desktopBridge.api.plugins.getDescriptor(plugin.pluginId),
      desktopBridge.api.plugins.getPermissions(plugin.pluginId)
    ])
    permissionsManifestId.value = manifestResult?.data?.id || ''
    permissionItems.value = manifestResult?.data?.permissions || []
    permissionSelection.value = grantedResult?.data || []
    permissionsDialogVisible.value = true
  } catch (err: any) {
    MessagePlugin.error(`读取插件权限失败: ${err.message || '未知错误'}`)
  }
}

async function useGuest(pluginId: string, guestId: string | null, rowId: string) {
  if (busyPluginId.value) return
  busyPluginId.value = rowId
  try {
    await desktopBridge.api.plugins.guestSelect(pluginId, guestId)
    if (guestId) localUserStore.userInfo.pluginId = pluginId
    for (const guest of guestLists.value[pluginId] ?? []) guest.selected = guest.id === guestId
    if (guestId) {
      const parent = plugins.value.find((item) => item.pluginId === pluginId)
      if (parent) parent.enabled = true
    }
    syncAfterPluginChange()
    MessagePlugin.success(guestId ? '已使用插件' : '已关闭插件')
  } catch (error: any) {
    MessagePlugin.error(error.message || '切换失败')
  } finally {
    busyPluginId.value = ''
  }
}
async function openGuestPermissions(pluginId: string, guest: GuestInfo) {
  try {
    permissionsPluginId.value = pluginId
    permissionsGuestId.value = guest.id
    permissionsPluginName.value = guest.name
    permissionItems.value = [
      {
        key: 'network',
        name: 'network.request',
        reason: '允许此子插件请求在线音乐服务并解析播放地址'
      },
      {
        key: 'network.private',
        name: 'network.private',
        reason: '允许此子插件访问本机或局域网接口'
      }
    ]
    if (plugins.value.find(item => item.pluginId === pluginId)?.descriptor?.guestAdapters?.some(
      (adapter: any) => adapter.id === guest.adapterId && adapter.pluginActions?.length)) {
      permissionItems.value.push({ key: 'plugin.invoke', name: 'plugin.invoke', reason: '允许调用兼容插件为此适配器声明的动作' })
    }
    permissionSelection.value = await desktopBridge.api.plugins.guestPermissions(pluginId, guest.id)
    permissionsDialogVisible.value = true
  } catch (error: any) {
    MessagePlugin.error(error.message || '读取权限失败')
  }
}
function removeGuest(pluginId: string, guest: GuestInfo) {
  const confirmation = DialogPlugin.confirm({
    header: '移除子插件',
    body: `确定移除“${guest.name}”及其授权记录吗？`,
    onConfirm: async () => {
      try {
        await desktopBridge.api.plugins.guestRemove(pluginId, guest.id)
        confirmation.destroy()
        await getPlugins()
        await refreshPluginContributions(true)
        MessagePlugin.success('已移除')
      } catch (error: any) {
        MessagePlugin.error(error.message || '移除失败')
      }
    },
    onClose: () => confirmation.destroy(),
    onCancel: () => confirmation.destroy()
  })
}

async function savePluginPermissionGrants() {
  try {
    if (permissionsGuestId.value) {
      await desktopBridge.api.plugins.guestSetPermissions(
        permissionsPluginId.value,
        permissionsGuestId.value,
        [...permissionSelection.value]
      )
      permissionsDialogVisible.value = false
      MessagePlugin.success('子插件权限已保存')
      await getPlugins()
      return
    }
    const result = await desktopBridge.api.plugins.savePermissions(permissionsPluginId.value, [
      ...permissionSelection.value
    ])
    if (result?.error) throw new Error(result.error)
    permissionsDialogVisible.value = false
    MessagePlugin.success('插件权限已保存')
  } catch (err: any) {
    MessagePlugin.error(`保存插件权限失败: ${err.message || '未知错误'}`)
  }
}

// 显示导入方式选择对话框
function showImportMethodDialog() {
  if (!importFormats.value.some((item) => item.value === importFormat.value))
    importFormat.value = 'ceru'
  importMethodDialog.value = true
}

function openInstallDialog() {
  showImportMethodDialog()
}

async function closePlugin(plugin: Plugin) {
  if (plugin.guest) return useGuest(plugin.parentPluginId!, null, plugin.pluginId)
  if (busyPluginId.value) return
  busyPluginId.value = plugin.pluginId
  try {
    const result = await desktopBridge.api.plugins.setEnabled(plugin.pluginId, false)
    if (result?.error) throw new Error(result.error)
    plugin.enabled = false
    plugin.disabled = true
    if (localUserStore.userInfo.pluginId === plugin.pluginId) localUserStore.userInfo.pluginId = ''
    syncAfterPluginChange()
    MessagePlugin.success(`已关闭 ${plugin.pluginInfo.name}`)
  } catch (error: any) {
    MessagePlugin.error(error.message || '关闭插件失败')
  } finally {
    busyPluginId.value = ''
  }
}

// 返回到插件类型选择
function backToTypeSelection() {
  importMethodDialog.value = false
  onlineUrl.value = '' // 清空在线地址
}

// 处理导入操作
async function handleImport() {
  try {
    importMethodDialog.value = false
    let result: ApiResult
    if (importFormat.value !== 'ceru') {
      const adapter = guestAdapters.value.find((item) => item.value === importFormat.value)
      if (!adapter) throw new Error('请先安装对应的兼容环境')
      if (importMethod.value === 'online' && !onlineUrl.value.trim())
        throw new Error('请输入插件下载地址')
      const guest = await desktopBridge.api.plugins.guestImport(
        adapter.pluginId,
        adapter.adapterId,
        importMethod.value === 'online' ? onlineUrl.value.trim() : undefined
      )
      if (guest) {
        await getPlugins()
        await refreshPluginContributions(true)
        MessagePlugin.success(`已导入 ${guest.name}`)
      }
      onlineUrl.value = ''
      return
    }

    if (importMethod.value === 'local') {
      // 本地导入：调用文件选择API
      result = (await desktopBridge.api.plugins.selectAndAddPlugin(type.value)) as ApiResult
    } else {
      // 在线导入：调用在线下载API
      if (!onlineUrl.value.trim()) {
        MessagePlugin.warning('请输入插件下载地址')
        importMethodDialog.value = true
        return
      }

      // 验证URL格式
      try {
        new URL(onlineUrl.value)
      } catch {
        MessagePlugin.warning('请输入有效的URL地址')
        importMethodDialog.value = true
        return
      }

      result = (await desktopBridge.api.plugins.downloadAndAddPlugin(
        onlineUrl.value,
        type.value
      )) as ApiResult
    }

    // 检查用户是否取消了操作
    if (result && result.canceled) {
      return
    }

    // 检查结果是否包含错误
    if (result && typeof result === 'object' && 'error' in result) {
      MessagePlugin.error(`安装插件失败\n${pluginInstallErrorMessage(result.error)}`)
      console.error('安装插件失败:', result.error)
    } else {
      // 安装成功才刷新插件列表
      await getPlugins()
      // 显示成功消息
      if (result && result.pluginInfo) {
        MessagePlugin.success(`插件 "${result.pluginInfo.name}" 安装成功，请在列表中点击使用`)
      } else {
        MessagePlugin.success('插件安装成功，请在列表中点击使用')
      }
    }

    // 重置状态
    onlineUrl.value = ''
  } catch (err: any) {
    console.error('安装插件失败:', err)
    MessagePlugin.error(`安装插件失败\n${pluginInstallErrorMessage(err)}`)
  }
}

// 卸载插件
async function repairPlugin(plugin: Plugin) {
  busyPluginId.value = plugin.pluginId
  try {
    const result = await desktopBridge.api.plugins.updateLocal(plugin.pluginId)
    if (result?.canceled) return
    if (result?.error) throw new Error(result.error)
    await getPlugins()
    await refreshPluginContributions(true)
    MessagePlugin.success('插件已重新安装')
  } catch (error: any) {
    MessagePlugin.error(error.message || '重新安装失败，原文件已保留')
  } finally {
    busyPluginId.value = ''
  }
}

async function uninstallPlugin(pluginId: string, pluginName: string) {
  try {
    // 使用TDesign对话框，替代confirm
    const dialog = DialogPlugin.confirm({
      header: '确认卸载',
      body: `确定要卸载插件 "${pluginName}" 吗？`,
      confirmBtn: '确认卸载',
      cancelBtn: '取消',
      onConfirm: async () => {
        // 用户确认后，开始卸载操作
        loading.value = true

        const result = (await desktopBridge.api.plugins.uninstallPlugin(pluginId)) as ApiResult

        // 检查结果是否包含错误
        if (result && typeof result === 'object' && 'error' in result) {
          // 使用TDesign消息提示，替代alert
          MessagePlugin.error(`卸载插件失败: ${result.error}`)
          console.error('卸载插件失败:', result.error)
        } else {
          // 卸载成功才刷新插件列表
          await getPlugins()
          // 显示成功消息
          if (pluginId === localUserStore.userInfo.pluginId) {
            localUserStore.userInfo.pluginId = ''
            localUserStore.userInfo.pluginName = ''
            localUserStore.userInfo.supportedSources = {}
            localUserStore.userInfo.selectSources = ''
            localUserStore.userInfo.selectQuality = ''
          }
          MessagePlugin.success(`插件 "${pluginName}" 卸载成功！`)
        }
        dialog.destroy()
      }
    })
  } catch (err: any) {
    // 使用TDesign消息提示，替代alert
    console.error('卸载插件失败:', err)
    MessagePlugin.error(`卸载插件失败: ${err.message || '未知错误'}`)
  } finally {
    loading.value = false
  }
}

// 刷新插件列表
async function refreshPlugins() {
  await getPlugins()
}

// 查看插件日志
async function viewPluginLogs(pluginId: string, pluginName: string) {
  try {
    currentLogPluginId.value = pluginId
    currentLogPluginName.value = pluginName
    logCategoryFilter.value = 'all'
    logSearchQuery.value = ''
    diagnosticsExpanded.value = false
    showScrollToBottom.value = false
    logDialogVisible.value = true
    await loadPluginLogs()
  } catch (err: any) {
    console.error('打开日志弹窗失败:', err)
    MessagePlugin.error(`打开日志弹窗失败: ${err.message || '未知错误'}`)
  }
}

// 加载插件日志
async function loadPluginLogs() {
  if (!currentLogPluginId.value) return

  logsLoading.value = true
  logsError.value = null

  try {
    const id = currentLogPluginId.value
    diagnostics.value = undefined
    const [result, snapshot] = await Promise.all([
      desktopBridge.api.plugins.getPluginLog(id), desktopBridge.api.plugins.runtimeDiagnostics(id)
    ])
    if (id !== currentLogPluginId.value) return
    diagnostics.value = snapshot
    if (result && Array.isArray(result)) {
      logs.value = result
      // 换插件/刷新时清掉旧的折叠状态，避免索引串扰
      collapsedGroups.value = new Set()
      // 滚动到底部显示最新日志
      await nextTick()
      setTimeout(() => {
        if (logContentRef.value) {
          logContentRef.value.scrollTop = logContentRef.value.scrollHeight
        }
      }, 100)
    } else {
      logs.value = []
      collapsedGroups.value = new Set()
    }
  } catch (err: any) {
    console.error('加载插件日志失败:', err)
    logsError.value = err.message || '加载日志失败'
    logs.value = []
  } finally {
    logsLoading.value = false
  }
}

// 刷新日志
async function refreshLogs() {
  try {
    await loadPluginLogs()
  } catch (err: any) {
    console.error('刷新日志失败:', err)
    MessagePlugin.error(`刷新日志失败: ${err.message || '未知错误'}`)
  }
}

function formatEntriesForExport(entries: ParsedLogEntry[]): string[] {
  return entries.map((entry) => {
    const ts = entry.t
      ? new Date(entry.t).toISOString().replace('T', ' ').replace('Z', '')
      : '----------  --:--:--.---'
    const lvl = entry.level.toUpperCase().padEnd(8, ' ')
    const indent = '  '.repeat(entry.depth)
    const prefix = entry.isGroup ? '▼ ' : ''
    return `[${ts}] [${lvl}] ${indent}${prefix}${entry.message}`
  })
}

async function copyLogs() {
  try {
    const source = filteredLogs.value
    if (source.length === 0) {
      MessagePlugin.warning('当前没有可复制的日志')
      return
    }
    const text = formatEntriesForExport(source).join('\n')
    await navigator.clipboard.writeText(text)
    MessagePlugin.success(`已复制 ${source.length} 条日志到剪贴板`)
  } catch (err: any) {
    console.error('复制日志失败:', err)
    MessagePlugin.error(`复制日志失败: ${err.message || '未知错误'}`)
  }
}

function scrollToLogBottom() {
  if (!logContentRef.value) return
  logContentRef.value.scrollTo({
    top: logContentRef.value.scrollHeight,
    behavior: 'smooth'
  })
  showScrollToBottom.value = false
}

function handleLogScroll() {
  const el = logContentRef.value
  if (!el) return
  const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
  showScrollToBottom.value = distanceToBottom > 100
}

function resetLogFilters() {
  logCategoryFilter.value = 'all'
  logSearchQuery.value = ''
}

function toggleRequestIdFilter(reqId: string) {
  if (!reqId) return
  if (logSearchQuery.value.trim() === reqId) {
    logSearchQuery.value = ''
  } else {
    logSearchQuery.value = reqId
  }
}

// 导出日志为可读 .log 文本
function exportLogs() {
  try {
    if (logs.value.length === 0) {
      MessagePlugin.warning('没有可导出的日志')
      return
    }

    const lines = formatEntriesForExport(parsedLogs.value)

    const header =
      `# Ceru Music Plugin Log\n` +
      `# Plugin: ${currentLogPluginName.value} (${currentLogPluginId.value})\n` +
      `# Exported: ${new Date().toISOString()}\n` +
      `# Entries: ${parsedLogs.value.length}\n` +
      `# ----------------------------------------\n`
    const content = header + lines.join('\n') + '\n'

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)

    const safeName = (currentLogPluginName.value || currentLogPluginId.value || 'plugin')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 60)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
    const filename = `${safeName}_${stamp}.log`

    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)

    MessagePlugin.success(`已导出 ${parsedLogs.value.length} 条日志`)
  } catch (err: any) {
    console.error('导出日志失败:', err)
    MessagePlugin.error(`导出日志失败: ${err.message || '未知错误'}`)
  }
}

// ==================== 服务插件方法 ====================

// 打开配置对话框
async function openConfigDialog(plugin: Plugin) {
  configPluginId.value = plugin.pluginId
  configPluginName.value = plugin.pluginInfo.name
  configTestResult.value = null

  try {
    // 获取配置 schema
    const schemaRes = await desktopBridge.api.plugins.getConfigSchema(plugin.pluginId)
    configSchema.value = schemaRes?.data || []

    // 获取已保存的配置
    const configRes = await desktopBridge.api.plugins.getConfig(plugin.pluginId)
    const savedConfig = configRes?.data || {}

    // 用 schema 默认值填充
    const values: Record<string, any> = {}
    for (const field of configSchema.value) {
      values[field.key] = savedConfig[field.key] ?? field.default ?? ''
    }
    configValues.value = values

    configDialogVisible.value = true
  } catch (err: any) {
    MessagePlugin.error(`获取插件配置失败: ${err.message}`)
  }
}

// 保存配置
async function savePluginConfig() {
  configSaving.value = true
  try {
    // 验证必填字段
    for (const field of configSchema.value) {
      if (field.required && !configValues.value[field.key]) {
        MessagePlugin.warning(`请填写 ${field.label}`)
        configSaving.value = false
        return
      }
    }

    // toRaw + JSON round-trip 去除 Vue Proxy，避免 IPC structuredClone 报错
    const plainConfig = JSON.parse(JSON.stringify(toRaw(configValues.value)))
    await desktopBridge.api.plugins.saveConfig(configPluginId.value, plainConfig)
    MessagePlugin.success('配置已保存')
    configDialogVisible.value = false
  } catch (err: any) {
    MessagePlugin.error(`保存配置失败: ${err.message}`)
  } finally {
    configSaving.value = false
  }
}

// 测试连接
async function testPluginConnection() {
  configTesting.value = true
  configTestResult.value = null

  try {
    // 先保存当前配置
    const plainConfig = JSON.parse(JSON.stringify(toRaw(configValues.value)))
    await desktopBridge.api.plugins.saveConfig(configPluginId.value, plainConfig)

    const result = await desktopBridge.api.plugins.testConnection(configPluginId.value)
    configTestResult.value = result
    if (result?.success) {
      MessagePlugin.success(result.message || '连接成功')
    } else {
      MessagePlugin.error(result?.message || '连接失败')
    }
  } catch (err: any) {
    configTestResult.value = { success: false, message: err.message }
    MessagePlugin.error(`测试连接失败: ${err.message}`)
  } finally {
    configTesting.value = false
  }
}

// 打开导入歌单
function openImportDialog(plugin: Plugin) {
  importPluginId.value = plugin.pluginId
  importPluginName.value = plugin.pluginInfo.name
  importDialogVisible.value = true
}

// 检查插件是否是服务插件
function isServicePlugin(plugin: Plugin): boolean {
  return plugin.pluginType === 'service'
}

// 格式化时间
function formatTime(date: Date): string {
  return date.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

// 格式化日志时间（基于真实时间戳；旧格式行没时间戳时返回 '--:--:--'）
function formatLogTime(ts: number | null): string {
  if (ts == null) return '--:--:--'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '--:--:--'
  return d.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

/**
 * 解析单行日志。
 *   - 优先按 NDJSON 解析（{t,l,m}）
 *   - 兼容旧格式 "level message"（level ∈ log/info/warn/error/start/end）
 *   - 都不匹配时整行作为 log 级别消息
 */
function parseLogLine(raw: string): { t: number | null; level: PluginLogLevel; message: string } {
  const trimmed = raw.trimStart()
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed)
      if (obj && typeof obj === 'object' && typeof obj.l === 'string') {
        const lvl = obj.l as PluginLogLevel
        const validLevels: PluginLogLevel[] = [
          'log',
          'info',
          'warn',
          'error',
          'debug',
          'group',
          'groupEnd'
        ]
        if (validLevels.includes(lvl)) {
          return {
            t: typeof obj.t === 'number' ? obj.t : null,
            level: lvl,
            message: typeof obj.m === 'string' ? obj.m : ''
          }
        }
      }
    } catch {
      /* 不是合法 JSON，继续走 fallback */
    }
  }
  // 旧格式 fallback：以第一个空格切分
  const spaceIdx = raw.indexOf(' ')
  if (spaceIdx > 0) {
    const head = raw.slice(0, spaceIdx)
    const rest = raw.slice(spaceIdx + 1)
    switch (head) {
      case 'log':
      case 'info':
      case 'warn':
      case 'error':
      case 'debug':
        return { t: null, level: head, message: rest }
      case 'start':
        return { t: null, level: 'group', message: rest }
      case 'end':
        return { t: null, level: 'groupEnd', message: rest }
    }
  }
  return { t: null, level: 'log', message: raw }
}

function shortenCorrelationId(id: string): string {
  const clean = id.trim()
  if (!clean) return ''
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(clean) || /^[0-9a-f]{24,}$/i.test(clean)) {
    return `#${clean.slice(0, 6)}`
  }
  if (clean.length <= 10) return `#${clean}`
  return `#${clean.slice(0, 6)}…${clean.slice(-2)}`
}

function splitUrlDisplay(rawUrl: string): { host: string; path: string } {
  try {
    const u = new URL(rawUrl)
    const pathAndQuery = `${u.pathname || '/'}${u.search || ''}`
    return {
      host: u.host,
      path: pathAndQuery.length > 160 ? `${pathAndQuery.slice(0, 158)}…` : pathAndQuery
    }
  } catch {
    return { host: '', path: rawUrl }
  }
}

function extractTrailingJson(input: string): { head: string; payload: Record<string, any> | null } {
  const braceIdx = input.indexOf(' {')
  if (braceIdx < 0 || !input.trimEnd().endsWith('}')) {
    return { head: input.trim(), payload: null }
  }
  const jsonCandidate = input.slice(braceIdx + 1).trim()
  try {
    const parsed = JSON.parse(jsonCandidate)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { head: input.slice(0, braceIdx).trim(), payload: parsed }
    }
  } catch {
    /* ignore non-JSON tail */
  }
  return { head: input.trim(), payload: null }
}

function extractPayloadMeta(payload: Record<string, any> | null): {
  elapsedMs: number | null
  httpStatus: number | null
  chips: string[]
  hasErrorStatus: boolean
} {
  if (!payload) return { elapsedMs: null, httpStatus: null, chips: [], hasErrorStatus: false }
  const elapsedMs =
    typeof payload.elapsedMs === 'number' && Number.isFinite(payload.elapsedMs)
      ? Math.round(payload.elapsedMs)
      : null
  const httpStatus =
    typeof payload.status === 'number' && Number.isFinite(payload.status) ? payload.status : null
  const bizCode = payload.code
  const chips: string[] = []
  let hasErrorStatus = Boolean(httpStatus !== null && httpStatus >= 400)

  if (bizCode !== undefined && bizCode !== null && bizCode !== httpStatus) {
    chips.push(`code: ${bizCode}`)
  }
  for (const [k, v] of Object.entries(payload)) {
    if (k === 'elapsedMs' || k === 'status' || k === 'code') continue
    if (v === null || v === undefined || v === '') continue
    if (k === 'error' || k === 'err' || k === 'reason') hasErrorStatus = true
    const rendered = typeof v === 'object' ? JSON.stringify(v) : String(v)
    if (rendered.length <= 36 && chips.length < 3) {
      chips.push(`${k}: ${rendered}`)
    }
  }
  return { elapsedMs, httpStatus, chips, hasErrorStatus }
}

function decorateLogMessage(level: PluginLogLevel, rawMessage: string): DecoratedLogTokens {
  const msg = (rawMessage || '').trim()
  const baseErrorLevel = level === 'error' || level === 'warn'

  // 1) plugin-rpc <pluginHash> <method> <outcome>
  const rpcMatch = /^plugin-rpc\s+(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(msg)
  if (rpcMatch) {
    const [, instanceId, method, tailRaw = ''] = rpcMatch
    const tail = tailRaw.trim()
    const isOk = /^ok$/i.test(tail)
    const isErr = baseErrorLevel || /(error|fail|denied|timeout|reject)/i.test(tail)
    return {
      category: isErr ? 'error' : 'rpc',
      badge: 'RPC',
      badgeTone: isErr ? 'red' : 'slate',
      reqId: instanceId,
      shortReqId: shortenCorrelationId(instanceId),
      httpMethod: '',
      urlHost: '',
      urlPath: '',
      primary: method,
      secondary: isOk ? '' : tail,
      metaChips: [],
      statusText: isOk ? 'OK' : isErr ? 'ERR' : '',
      statusTone: isOk ? 'ok' : isErr ? 'err' : 'neutral',
      elapsedMs: null,
      isAnomaly: isErr
    }
  }

  // 2) [request:<id>] ...
  const reqMatch = /^\[request:([^\]]+)\]\s+(.+)$/.exec(msg)
  if (reqMatch) {
    const [, reqId, body] = reqMatch
    const { head, payload } = extractTrailingJson(body)
    const meta = extractPayloadMeta(payload)

    // 2a) HTTP <METHOD?> <URL> <phase?>
    const httpMatch = /^HTTP\s+(?:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+)?(\S+)(?:\s+(.*))?$/i.exec(head)
    if (httpMatch) {
      const [, verb = '', urlStr, phaseRaw = ''] = httpMatch
      const phase = phaseRaw.trim()
      const urlParts = splitUrlDisplay(urlStr)
      const isErr = baseErrorLevel || meta.hasErrorStatus || /(失败|错误|超时|error|fail)/i.test(phase)
      let statusText = ''
      let statusTone: DecoratedLogTokens['statusTone'] = 'neutral'
      if (meta.httpStatus !== null) {
        statusText = String(meta.httpStatus)
        statusTone = meta.httpStatus >= 400 ? 'err' : meta.httpStatus >= 300 ? 'warn' : 'ok'
      } else if (phase) {
        statusText = phase
        statusTone = isErr ? 'err' : phase === '开始' ? 'pending' : 'ok'
      }
      return {
        category: isErr ? 'error' : 'http',
        badge: 'HTTP',
        badgeTone: isErr ? 'red' : 'blue',
        reqId,
        shortReqId: shortenCorrelationId(reqId),
        httpMethod: verb.toUpperCase(),
        urlHost: urlParts.host,
        urlPath: urlParts.path,
        primary: urlParts.host ? '' : urlStr,
        secondary: '',
        metaChips: meta.chips,
        statusText,
        statusTone,
        elapsedMs: meta.elapsedMs,
        isAnomaly: isErr
      }
    }

    // 2b) Provider/operation call: <method> <开始|完成|失败|...>
    const opMatch = /^(\S+)(?:\s+(.*))?$/.exec(head)
    if (opMatch) {
      const [, opName, phaseRaw = ''] = opMatch
      const phase = phaseRaw.trim()
      const isErr = baseErrorLevel || meta.hasErrorStatus || /(失败|错误|异常|超时|error|fail)/i.test(phase)
      const isDone = phase === '完成' || /^ok$/i.test(phase)
      const isStart = phase === '开始'
      return {
        category: isErr ? 'error' : 'call',
        badge: 'CALL',
        badgeTone: isErr ? 'red' : 'teal',
        reqId,
        shortReqId: shortenCorrelationId(reqId),
        httpMethod: '',
        urlHost: '',
        urlPath: '',
        primary: opName,
        secondary: !isDone && !isStart && !isErr ? phase : '',
        metaChips: meta.chips,
        statusText: isDone ? '完成' : isStart ? '开始' : isErr ? phase || '异常' : '',
        statusTone: isDone ? 'ok' : isStart ? 'pending' : isErr ? 'err' : 'neutral',
        elapsedMs: meta.elapsedMs,
        isAnomaly: isErr
      }
    }
  }

  // 3) [plugin] or [<tag>] ...
  const tagMatch = /^\[([a-zA-Z0-9_-]{2,14})\]\s+([\s\S]+)$/.exec(msg)
  if (tagMatch) {
    const [, rawTag, content] = tagMatch
    const upper = rawTag.toUpperCase()
    const isErr = baseErrorLevel || upper === 'ERROR' || upper === 'ERR'
    const isWarn = level === 'warn' || upper === 'WARN'
    return {
      category: isErr || isWarn ? 'error' : 'plugin',
      badge: upper.length > 6 ? upper.slice(0, 6) : upper,
      badgeTone: isErr ? 'red' : isWarn ? 'amber' : 'indigo',
      reqId: '',
      shortReqId: '',
      httpMethod: '',
      urlHost: '',
      urlPath: '',
      primary: content,
      secondary: '',
      metaChips: [],
      statusText: '',
      statusTone: 'neutral',
      elapsedMs: null,
      isAnomaly: isErr || isWarn
    }
  }

  // 4) Fallback general console log
  const badgeByLevel: Record<PluginLogLevel, { label: string; tone: DecoratedLogTokens['badgeTone'] }> = {
    error: { label: 'ERR', tone: 'red' },
    warn: { label: 'WARN', tone: 'amber' },
    info: { label: 'INFO', tone: 'blue' },
    debug: { label: 'DBG', tone: 'indigo' },
    group: { label: 'GROUP', tone: 'teal' },
    groupEnd: { label: 'END', tone: 'neutral' },
    log: { label: 'LOG', tone: 'neutral' }
  }
  const b = badgeByLevel[level] || badgeByLevel.log
  return {
    category: baseErrorLevel ? 'error' : 'general',
    badge: b.label,
    badgeTone: b.tone,
    reqId: '',
    shortReqId: '',
    httpMethod: '',
    urlHost: '',
    urlPath: '',
    primary: rawMessage,
    secondary: '',
    metaChips: [],
    statusText: '',
    statusTone: 'neutral',
    elapsedMs: null,
    isAnomaly: baseErrorLevel
  }
}

/** 把原始行数组解析成带 depth / 折叠索引的渲染条目数组。 */
const parsedLogs = computed<ParsedLogEntry[]>(() => {
  const out: ParsedLogEntry[] = []
  // 用栈记录当前所处的 group 头索引，用于配对 groupEnd → 标记 groupEndIndex
  const groupStack: number[] = []
  let depth = 0
  for (let i = 0; i < logs.value.length; i++) {
    const parsed = parseLogLine(logs.value[i])
    if (parsed.level === 'group') {
      const entry: ParsedLogEntry = {
        t: parsed.t,
        level: 'group',
        message: parsed.message,
        depth,
        isGroup: true,
        key: i,
        decorated: decorateLogMessage('group', parsed.message)
      }
      out.push(entry)
      groupStack.push(out.length - 1)
      depth++
    } else if (parsed.level === 'groupEnd') {
      // 关闭最近一个 group；如果栈空说明是孤儿 groupEnd，直接忽略
      const headIdx = groupStack.pop()
      if (headIdx !== undefined) {
        out[headIdx].groupEndIndex = i
        depth = Math.max(0, depth - 1)
      }
      // groupEnd 本身不输出可见行（行为对齐 console.group 语义）
    } else {
      out.push({
        t: parsed.t,
        level: parsed.level,
        message: parsed.message,
        depth,
        isGroup: false,
        key: i,
        decorated: decorateLogMessage(parsed.level, parsed.message)
      })
    }
  }
  return out
})

/** 真实日志级别 → CSS class */
function logLevelClass(level: PluginLogLevel): string {
  switch (level) {
    case 'error':
      return 'log-error'
    case 'warn':
      return 'log-warn'
    case 'info':
      return 'log-info'
    case 'debug':
      return 'log-debug'
    case 'group':
      return 'log-group'
    default:
      return 'log-default'
  }
}

/** 计算折叠后实际展示的条目（被折叠 group 内部的行不渲染）。 */
const visibleLogs = computed<ParsedLogEntry[]>(() => {
  if (collapsedGroups.value.size === 0) return parsedLogs.value
  const result: ParsedLogEntry[] = []
  // skipUntilDepth：在折叠时，跳过深度 > 该值的所有后续条目，直到深度回到 <= 该值
  let skipUntilDepth = -1
  for (const entry of parsedLogs.value) {
    if (skipUntilDepth >= 0) {
      if (entry.depth <= skipUntilDepth) {
        skipUntilDepth = -1
      } else {
        continue
      }
    }
    result.push(entry)
    if (entry.isGroup && collapsedGroups.value.has(entry.key)) {
      skipUntilDepth = entry.depth
    }
  }
  return result
})

function matchesCategoryFilter(entry: ParsedLogEntry, filter: LogCategoryFilter): boolean {
  if (filter === 'all') return true
  const cat = entry.decorated.category
  if (filter === 'error') return entry.decorated.isAnomaly || cat === 'error'
  if (filter === 'http') return cat === 'http'
  if (filter === 'rpc') return cat === 'rpc'
  if (filter === 'call') return cat === 'call' || cat === 'plugin' || cat === 'general'
  return true
}

const logFilterTabs = computed(() => {
  const all = visibleLogs.value
  let callCount = 0
  let httpCount = 0
  let rpcCount = 0
  let errorCount = 0
  for (const e of all) {
    if (matchesCategoryFilter(e, 'call')) callCount++
    if (matchesCategoryFilter(e, 'http')) httpCount++
    if (matchesCategoryFilter(e, 'rpc')) rpcCount++
    if (matchesCategoryFilter(e, 'error')) errorCount++
  }
  return [
    { key: 'all' as const, label: '全部', count: all.length },
    { key: 'call' as const, label: '接口调用', count: callCount },
    { key: 'http' as const, label: '网络请求', count: httpCount },
    { key: 'rpc' as const, label: 'RPC', count: rpcCount },
    { key: 'error' as const, label: '异常', count: errorCount }
  ]
})

const activeRequestFilter = computed(() => {
  const q = logSearchQuery.value.trim().replace(/^#/, '')
  if (!q) return ''
  const hit = visibleLogs.value.find((e) => e.decorated.reqId && e.decorated.reqId === q)
  return hit ? q : ''
})

const filteredLogs = computed<ParsedLogEntry[]>(() => {
  const cat = logCategoryFilter.value
  const rawQuery = logSearchQuery.value.trim().toLowerCase()
  const cleanIdQuery = rawQuery.startsWith('#') ? rawQuery.slice(1) : rawQuery
  return visibleLogs.value.filter((entry) => {
    if (!matchesCategoryFilter(entry, cat)) return false
    if (!rawQuery) return true
    if (entry.message.toLowerCase().includes(rawQuery)) return true
    if (cleanIdQuery && entry.decorated.reqId.toLowerCase().includes(cleanIdQuery)) return true
    if (entry.decorated.shortReqId.toLowerCase().includes(rawQuery)) return true
    return false
  })
})

function toggleGroup(key: number) {
  const next = new Set(collapsedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedGroups.value = next
}

onMounted(async () => {
  stopInventoryChanges = desktopBridge.api.plugins.onChanged(change => {
    if (change?.type !== 'views-updated') scheduleInventoryRefresh()
  })
  // 确保store已初始化
  if (!localUserStore.initialization) {
    console.log('组件挂载时初始化store')
    localUserStore.init()
  }
  await getPlugins()
  void Promise.all([syncInstalledMarketInventory(), syncMarketCatalog(false)]).catch(() => {})
})
onBeforeUnmount(() => {
  stopInventoryChanges?.()
  clearTimeout(inventoryTimer)
  inventoryRequest++
})
</script>

<style scoped lang="scss">
.guest-format-picker {
  display: grid;
  gap: 8px;
  margin-bottom: 20px;
}
.guest-list {
  margin-top: 16px;
  display: grid;
  gap: 8px;
}
.guest-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 10px;
}
.guest-row p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.guest-buttons {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.permission-list {
  display: grid;
  gap: 12px;
  padding: 4px 0 12px;
}
.permission-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 12px;
  padding: 16px 18px;
}
.permission-copy {
  flex: 1;
  min-width: 0;
}
.permission-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--td-text-color-primary);
}
.permission-reason {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--td-text-color-secondary);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.page {
  container: plugin-settings / inline-size;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: var(--td-text-color-primary, #20232b);
  min-width: 0;
}
.plugins-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding: 22px 28px;
  max-width: 1120px;
  margin-inline: auto;
}
.plugin-actions-hearder {
  flex-shrink: 0;
  margin-bottom: 14px;
}
.plugins-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 2px;
}
.plugins-title-row h2 {
  margin: 0;
  font-size: 26px;
  line-height: 36px;
  font-weight: 600;
  letter-spacing: -0.6px;
}
.plugins-title-row > div {
  min-width: 0;
}
.manager-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.manager-actions :deep(.t-button) {
  flex-shrink: 0;
  height: 34px;
  padding-inline: 16px;
  border-radius: 8px;
}
.plugins-subtitle {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--td-text-color-secondary, #737985);
}
.plugins-subtitle-divider {
  margin-inline: 6px;
  color: var(--td-text-color-placeholder);
}
.plugin-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 20px;
  padding: 10px;
  background: var(--td-bg-color-container, #fff);
  border: 1px solid color-mix(in srgb, var(--td-component-stroke) 70%, transparent);
  border-radius: 12px;
}
.plugin-search {
  flex: 1 1 220px;
  max-width: 360px;
  min-width: 0;
}
.plugin-search :deep(.t-input) {
  border-color: transparent;
  background: var(--td-bg-color-secondarycontainer);
  border-radius: 7px;
}
.plugin-search :deep(.t-input--focused) {
  border-color: var(--td-brand-color);
}
.plugin-toolbar :deep(.t-radio-group) {
  border-radius: 7px;
}
.plugin-toolbar > :last-child {
  margin-left: auto;
}
.plugin-import-dialog-anchor {
  height: 0;
}

.loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 0;
  background: var(--plugins-container-bg);
  border-radius: 12px;
  margin: 20px 0;
}

.spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--plugins-border);
  border-radius: 50%;
  border-top-color: var(--plugins-loading-spinner);
  animation: spin 1s ease-in-out infinite;
  margin-bottom: 16px;
}

.loading span {
  color: var(--plugins-text-secondary);
  font-size: 14px;
}

.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 0;
  color: var(--plugins-text-secondary);
  background: var(--plugins-container-bg);
  border-radius: 12px;
  margin: 20px 0;
}

.error-state p {
  color: var(--plugins-text-primary);
  font-size: 16px;
  margin: 8px 0;
}

.error-message {
  color: var(--plugins-error-color);
  margin-bottom: 20px;
  text-align: center;
  max-width: 80%;
  font-size: 14px;
  line-height: 1.5;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 0;
  color: var(--plugins-text-secondary);
  background: var(--plugins-container-bg);
  border-radius: 12px;
  margin: 20px 0;
}

.empty-state p {
  color: var(--plugins-text-primary);
  font-size: 16px;
  margin: 8px 0;
}

.hint {
  font-size: 14px;
  color: var(--plugins-text-muted);
  line-height: 1.5;
}

.plugin-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  align-content: start;
  padding: 3px 8px 12px 3px;
  display: grid;
  gap: 10px;
}
.plugin-list:focus-visible {
  outline: 2px solid var(--td-brand-color);
  outline-offset: -2px;
  border-radius: 12px;
}
.plugin-item {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: start;
  gap: 14px;
  padding: 18px;
  border: 1px solid color-mix(in srgb, var(--td-component-stroke, #eaecf0) 80%, transparent);
  border-radius: 12px;
  background: var(--td-bg-color-container, #fff);
  transition:
    border-color 180ms ease,
    background-color 180ms ease,
    transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 220ms cubic-bezier(0.16, 1, 0.3, 1);
}
.plugin-item:hover {
  background: var(--td-bg-color-container-hover, #f7f8fa);
  transform: translateY(-1px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.04);
}
.plugin-card-flip-move {
  transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1);
}
.plugin-card-flip-enter-active {
  transition:
    opacity 240ms cubic-bezier(0.16, 1, 0.3, 1),
    transform 260ms cubic-bezier(0.16, 1, 0.3, 1);
}
.plugin-card-flip-leave-active {
  transition:
    opacity 130ms ease-in,
    transform 130ms ease-in;
}
.plugin-card-flip-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.985);
}
.plugin-card-flip-leave-to {
  opacity: 0;
  transform: scale(0.975);
}
.plugin-item.selected {
  border-color: color-mix(in srgb, var(--td-brand-color) 35%, var(--td-component-stroke));
}
.plugin-item:focus-within {
  border-color: var(--td-brand-color);
}
.plugin-mark {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  color: #3d4051;
  background: var(--td-bg-color-secondarycontainer);
  border: 1px solid color-mix(in srgb, var(--td-component-stroke) 60%, transparent);
}
.plugin-record {
  width: 40px;
  height: 40px;
}
.plugin-mark.is-adapter {
  color: var(--td-brand-color);
  background: var(--td-brand-color-light);
}
.plugin-info {
  min-width: 0;
}
.plugin-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
}
.plugin-heading h3 {
  margin: 0;
  min-width: 0;
  font-size: 15px;
  line-height: 24px;
  font-weight: 600;
  letter-spacing: -0.2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.format-badge {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.native-format {
  background-color: #2563eb;
  color: #ffffff;
}
.guest-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.version {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--td-text-color-secondary);
  white-space: nowrap;
  line-height: 18px;
}
.plugin-update-pill {
  appearance: none;
  border: 1px solid color-mix(in srgb, var(--td-brand-color) 32%, transparent);
  background: var(--td-brand-color-light);
  color: var(--td-brand-color);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}
.plugin-update-pill:hover:not(:disabled) {
  background: var(--td-brand-color);
  color: var(--td-text-color-anti, #fff);
}
.plugin-update-pill:disabled {
  opacity: 0.6;
  cursor: wait;
}
.plugin-update-pill.incompatible {
  border-color: color-mix(in srgb, var(--td-warning-color) 35%, transparent);
  background: var(--td-warning-color-light);
  color: var(--td-warning-color);
  cursor: help;
}
.market-update-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 12px;
  padding: 11px 15px;
  border-radius: 11px;
  border: 1px solid color-mix(in srgb, var(--td-brand-color) 28%, var(--td-component-stroke));
  background: color-mix(in srgb, var(--td-brand-color-light) 55%, var(--td-bg-color-container));
}
.update-banner-copy {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.update-banner-icon {
  font-size: 20px;
  color: var(--td-brand-color);
  flex-shrink: 0;
}
.update-banner-copy strong {
  display: block;
  font-size: 13px;
  line-height: 1.4;
  color: var(--td-text-color-primary);
}
.update-banner-copy span {
  display: block;
  font-size: 12px;
  line-height: 1.45;
  color: var(--td-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: min(520px, 60vw);
}
.update-banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.description {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  margin: 5px 0 0;
  color: var(--td-text-color-secondary);
  font-size: 13px;
  line-height: 21px;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.plugin-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin-top: 10px;
}
.plugin-details {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--td-text-color-secondary);
  font-size: 12px;
  line-height: 20px;
}
.plugin-sources {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}
.source-tag {
  font-size: 11px;
  color: var(--td-text-color-secondary);
  line-height: 20px;
  padding: 0 6px;
  border-radius: 4px;
  overflow-wrap: anywhere;
  background: var(--td-bg-color-secondarycontainer, #f7f8fa);
}
.current-tag {
  margin-left: 8px;
  color: var(--td-brand-color);
  font-size: 12px;
}
.plugin-load-error {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--td-error-color-1);
  color: var(--td-error-color);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.plugin-actions {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  justify-content: flex-end;
  align-items: center;
  max-width: none;
  flex-shrink: 0;
  gap: 6px 4px;
  padding-top: 1px;
}
.plugin-actions :deep(.t-button) {
  border-radius: 7px;
  flex-shrink: 0;
}
.plugin-use-button {
  min-width: 60px;
  margin-right: 4px;
}
@container plugin-settings (max-width: 680px) {
  .plugins-container {
    padding: 16px;
  }
  .plugin-toolbar {
    flex-wrap: wrap;
    gap: 12px;
  }
  .plugin-search {
    flex-basis: 100%;
    max-width: none;
  }
  .plugin-item {
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 8px 12px;
    padding: 12px;
  }
  .plugin-actions {
    grid-column: 2;
    flex-wrap: wrap;
    justify-content: flex-start;
    max-width: none;
    padding-top: 0;
  }
  .plugin-heading {
    flex-wrap: wrap;
  }
  .plugin-heading h3 {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .guest-row {
    flex-wrap: wrap;
  }
}
@container plugin-settings (max-width: 420px) {
  .plugins-container {
    padding: 12px;
  }
  .plugins-title-row {
    flex-wrap: wrap;
  }
  .plugin-toolbar :deep(.t-radio-group) {
    max-width: 100%;
    overflow-x: auto;
  }
  .plugin-actions {
    grid-column: 1 / -1;
    padding-top: 10px;
    border-top: 1px solid var(--td-component-stroke);
  }
}
@media (prefers-reduced-motion: reduce) {
  .plugin-item {
    transition: none;
  }
}

.config-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 0;
}

.config-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.config-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--plugins-text-primary);

  .required-mark {
    color: #e34d59;
    margin-left: 2px;
  }
}

.config-test {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--plugins-border);

  .test-result {
    font-size: 13px;
    &.success {
      color: #2ba471;
    }
    &.fail {
      color: #e34d59;
    }
  }
}

/* 插件日志样式已统一移至底部全局 .ceru-plugin-log-dialog（因 attach="body"） */

@keyframes spin {
  0% {
    transform: rotate(0deg);
  }

  100% {
    transform: rotate(360deg);
  }
}

/* 导入方式选择样式 */
.import-method-container {
  padding: 16px 0;
}

.online-input-container {
  margin-top: 16px;
}

.hint-text {
  font-size: 13px;
  color: var(--plugins-text-muted);
  margin-top: 8px;
  line-height: 1.5;
}

.local-hint-container {
  margin-top: 16px;
  padding: 12px;
  background: var(--plugins-border);
  border-radius: 8px;
}

/* 响应式设计 */
</style>

<style lang="scss">
.t-dialog__position:has(.ceru-plugin-log-dialog) {
  padding: 16px 20px !important;
  box-sizing: border-box;
}

.t-dialog.ceru-plugin-log-dialog {
  --plog-bg: var(--plugins-console-bg, #0d1117);
  --plog-card-bg: color-mix(in srgb, var(--plugins-console-header-bg, #161b22) 55%, var(--plugins-console-bg, #0d1117));
  --plog-header-bg: var(--plugins-console-header-bg, #161b22);
  --plog-border: rgba(255, 255, 255, 0.09);
  --plog-border-strong: rgba(255, 255, 255, 0.14);
  --plog-text: var(--plugins-console-text, #f0f6fc);
  --plog-text-secondary: #94a3b8;
  --plog-text-muted: #6e7681;
  --plog-row-hover: rgba(255, 255, 255, 0.042);
  --plog-accent: var(--plugins-console-prompt, var(--td-brand-color, #2ba471));

  position: relative;
  display: flex;
  flex-direction: column;
  height: min(85vh, 960px);
  max-height: calc(100dvh - 52px);
  min-width: min(680px, calc(100vw - 32px));
  min-height: min(440px, calc(100dvh - 32px));
  padding: 0 !important;
  background: var(--plog-bg) !important;
  border-radius: 14px !important;
  border: 1px solid var(--plog-border-strong) !important;
  box-shadow:
    0 28px 80px rgba(0, 0, 0, 0.52),
    0 4px 20px rgba(0, 0, 0, 0.25),
    0 1px 0 rgba(255, 255, 255, 0.05) inset !important;
  overflow: hidden;
  box-sizing: border-box;
  transition:
    width 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    height 0.24s cubic-bezier(0.22, 1, 0.36, 1);

  &.is-resizing {
    transition: none !important;
    user-select: none;
  }

  &.is-maximized {
    height: calc(100dvh - 32px);
    max-height: calc(100dvh - 32px);
  }

  /* 边缘与角落自由缩放手柄 */
  .plog-resize-handle {
    position: absolute;
    z-index: 12;
    touch-action: none;

    &.is-right {
      top: 0;
      right: 0;
      width: 7px;
      height: calc(100% - 16px);
      cursor: ew-resize;
    }

    &.is-left {
      top: 0;
      left: 0;
      width: 7px;
      height: calc(100% - 16px);
      cursor: ew-resize;
    }

    &.is-bottom {
      left: 16px;
      right: 16px;
      bottom: 0;
      height: 7px;
      cursor: ns-resize;
    }

    &.is-sw {
      left: 0;
      bottom: 0;
      width: 16px;
      height: 16px;
      cursor: nesw-resize;
    }

    &.is-se {
      right: 0;
      bottom: 0;
      width: 18px;
      height: 18px;
      cursor: nwse-resize;
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
      padding: 4px;
      box-sizing: border-box;

      &:hover .plog-resize-grip {
        opacity: 0.9;
      }
    }
  }

  .plog-resize-grip {
    width: 9px;
    height: 9px;
    opacity: 0.38;
    transition: opacity 0.15s ease;
    background:
      linear-gradient(
        135deg,
        transparent 45%,
        rgba(148, 163, 184, 0.75) 46%,
        rgba(148, 163, 184, 0.75) 54%,
        transparent 55%,
        transparent 72%,
        rgba(148, 163, 184, 0.85) 73%,
        rgba(148, 163, 184, 0.85) 82%,
        transparent 83%
      );
  }

  > .t-dialog__header {
    flex-shrink: 0;
    padding: 0 !important;
    margin: 0 !important;
    background: var(--plog-header-bg) !important;
    border-bottom: 1px solid var(--plog-border);

    .t-dialog__header-content {
      width: 100%;
      min-width: 0;
    }
  }

  /* 窗口内部四周留白，让运行状态与终端控制台舒展内嵌 */
  > .t-dialog__body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 20px 20px !important;
    margin: 0 !important;
    background: var(--plog-bg) !important;
    overflow: hidden;
    box-sizing: border-box;
  }

  /* 经典红绿灯顶栏 */
  .log-dialog-header {
    display: flex;
    align-items: center;
    padding: 13px 20px;
    background: linear-gradient(135deg, var(--plog-header-bg) 0%, var(--plog-bg) 100%);
    min-height: 48px;
    width: 100%;
    box-sizing: border-box;
    gap: 14px;

    .log-title {
      display: flex;
      align-items: center;
      gap: 9px;
      color: var(--plog-text);
      font-weight: 600;
      font-size: 14px;
      flex: 1;
      min-width: 0;

      .iconfont {
        font-size: 16px;
        color: var(--plog-accent);
        flex-shrink: 0;
      }

      .log-title-name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .log-count-pill {
        flex-shrink: 0;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
    }

    .log-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-right: 6px;
      flex-shrink: 0;

      .t-button {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid var(--plog-border-strong);
        color: var(--plog-text);
        font-size: 12px;
        padding: 4px 12px;
        height: 28px;
        border-radius: 7px;
        transition: all 0.16s ease;

        &:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.14) !important;
          border-color: var(--plog-accent);
        }
      }
    }

    .mac-controls {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-direction: row-reverse;
      flex-shrink: 0;

      .mac-button {
        width: 12.5px;
        height: 12.5px;
        border-radius: 50%;
        cursor: pointer;
        position: relative;
        transition: transform 0.16s ease, filter 0.16s ease, box-shadow 0.16s ease;

        &:hover {
          transform: scale(1.1);
          filter: brightness(1.08);
        }

        &:active {
          transform: scale(0.95);
        }

        &.close {
          background: var(--plugins-mac-close, #ff5f57);
          box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15) inset;

          &:hover {
            background: #ff3b30;
            box-shadow: 0 0 8px rgba(255, 59, 48, 0.45);
          }
        }

        &.minimize {
          background: var(--plugins-mac-minimize, #ffbd2e);
          box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15) inset;

          &:hover {
            background: #ff9500;
            box-shadow: 0 0 8px rgba(255, 189, 46, 0.4);
          }
        }

        &.maximize {
          background: var(--plugins-mac-maximize, #28ca42);
          box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15) inset;

          &:hover {
            background: #30d158;
            box-shadow: 0 0 8px rgba(48, 209, 88, 0.4);
          }
        }
      }
    }
  }

  /* 运行状态卡片（带平滑 Grid 展开/收起过渡） */
  .runtime-diagnostics {
    flex-shrink: 0;
    margin: 0;
    background: var(--plog-header-bg);
    border: 1px solid var(--plog-border);
    border-radius: 10px;
    color: var(--plog-text);
    font-family: 'JetBrains Mono', 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-size: 12px;
    overflow: hidden;
    transition: border-color 0.2s ease, background-color 0.2s ease;

    &.is-open {
      border-color: var(--plog-border-strong);
    }

    .diag-summary {
      width: 100%;
      border: none;
      background: transparent;
      font: inherit;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      cursor: pointer;
      user-select: none;
      color: var(--plog-text);
      opacity: 0.9;
      text-align: left;
      transition: opacity 0.16s ease, background-color 0.16s ease;

      &:hover {
        opacity: 1;
        background: rgba(255, 255, 255, 0.04);
      }
    }

    .diag-caret {
      display: inline-block;
      font-size: 11px;
      color: var(--plog-accent);
      transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
    }

    &.is-open .diag-caret {
      transform: rotate(90deg);
    }

    .diag-label {
      font-weight: 600;
    }

    .diag-pill {
      padding: 1.5px 8px;
      border-radius: 999px;
      font-size: 11px;
      color: #94a3b8;
      background: rgba(255, 255, 255, 0.06);
      font-variant-numeric: tabular-nums;
    }

    .diag-collapse {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      transition:
        grid-template-rows 0.28s cubic-bezier(0.22, 1, 0.36, 1),
        opacity 0.22s ease;
    }

    &.is-open .diag-collapse {
      grid-template-rows: 1fr;
      opacity: 1;
    }

    .diag-collapse-inner {
      min-height: 0;
      overflow: hidden;
    }

    .diag-body {
      max-height: 150px;
      overflow-y: auto;
      padding: 8px 16px 11px 28px;
      border-top: 1px dashed var(--plog-border);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .diag-row {
      display: flex;
      align-items: baseline;
      gap: 10px;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }

    .diag-time {
      flex-shrink: 0;
      color: var(--plog-text-muted);
      font-variant-numeric: tabular-nums;
    }

    .diag-method {
      color: #93c5fd;
    }

    .diag-origin {
      color: var(--plog-text-muted);
      opacity: 0.85;
    }

    .diag-tag {
      padding: 0 6px;
      border-radius: 4px;
      background: rgba(52, 211, 153, 0.14);
      color: #6ee7b7;
      font-size: 11px;
    }

    .diag-err {
      color: #f87171;
    }

    .diag-empty {
      margin: 2px 0;
      color: var(--plog-text-muted);
    }
  }

  /* 终端主容器卡片 */
  .console-container {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--plog-card-bg);
    border: 1px solid var(--plog-border);
    border-radius: 10px;
    overflow: hidden;
  }

  .console-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 8px 14px;
    background: var(--plog-header-bg);
    border-bottom: 1px solid var(--plog-border);
    flex-shrink: 0;

    .console-info {
      display: flex;
      align-items: center;
      gap: 9px;
      font-family: 'JetBrains Mono', 'SF Mono', 'Monaco', 'Consolas', monospace;
      font-size: 12px;
      min-width: 0;

      .console-prompt {
        color: var(--plog-accent);
        font-weight: 700;
      }

      .console-path {
        color: var(--plugins-console-path, #8b949e);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    }

    .console-controls {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-left: auto;
    }
  }

  .plog-filter-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2.5px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.06);
  }

  .plog-filter-tab {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: #94a3b8;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.14s ease;

    &:hover {
      color: #e2e8f0;
    }

    &.is-active {
      color: #f8fafc;
      background: rgba(255, 255, 255, 0.11);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
    }

    &.has-alert:not(.is-active) {
      color: #fca5a5;
    }

    .plog-tab-count {
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      padding: 0 5px;
      line-height: 14px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: inherit;
      opacity: 0.85;
    }

    &.has-alert .plog-tab-count {
      background: rgba(239, 68, 68, 0.22);
      color: #fca5a5;
      opacity: 1;
    }
  }

  .plog-search-box {
    position: relative;
    display: flex;
    align-items: center;
    width: 185px;
    height: 28px;
    padding: 0 7px 0 26px;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    transition: border-color 0.15s ease, background-color 0.15s ease;

    &:focus-within,
    &.has-value {
      background: rgba(255, 255, 255, 0.07);
      border-color: color-mix(in srgb, var(--plog-accent) 60%, transparent);
    }

    .plog-search-icon {
      position: absolute;
      left: 8px;
      color: #64748b;
      pointer-events: none;
    }

    .plog-search-input {
      width: 100%;
      border: none;
      outline: none;
      background: transparent;
      color: #e2e8f0;
      font-size: 11.5px;
      font-family: inherit;

      &::placeholder {
        color: #64748b;
      }
    }

    .plog-search-clear {
      width: 15px;
      height: 15px;
      border: none;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.12);
      color: #cbd5e1;
      font-size: 11px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      padding: 0;

      &:hover {
        background: rgba(255, 255, 255, 0.22);
        color: #fff;
      }
    }
  }

  /* 日志滚动视口（四周舒适内边距） */
  .plog-viewport-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--plog-bg);
  }

  .plog-viewport {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 14px 16px;
    background: var(--plog-bg);
    font-family: 'JetBrains Mono', 'SF Mono', 'Cascadia Code', 'Fira Code', 'Consolas', monospace;
    font-size: 12.2px;
    line-height: 1.5;
    scrollbar-width: thin;
    scrollbar-color: #283141 transparent;

    &.is-centered {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }

    &::-webkit-scrollbar {
      width: 7px;
    }

    &::-webkit-scrollbar-track {
      background: transparent;
    }

    &::-webkit-scrollbar-thumb {
      background: rgba(148, 163, 184, 0.22);
      border-radius: 999px;

      &:hover {
        background: rgba(148, 163, 184, 0.36);
      }
    }
  }

  .plog-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: #64748b;
    font-family: var(--td-font-family);
    font-size: 13px;

    .plog-empty-svg {
      opacity: 0.45;
    }
  }

  .plog-spinner {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.1);
    border-top-color: #34d399;
    animation: plogSpin 0.85s linear infinite;
  }

  .plog-reset-filter-btn {
    margin-top: 2px;
    padding: 5px 12px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.05);
    color: #cbd5e1;
    font-size: 12px;
    cursor: pointer;

    &:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
    }
  }

  .plog-error-banner {
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 560px;
    padding: 12px 16px;
    border-radius: 10px;
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(248, 113, 113, 0.28);
    color: #fca5a5;
    font-size: 12.5px;

    .plog-error-badge {
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 700;
      background: rgba(239, 68, 68, 0.25);
      color: #fecaca;
    }
  }

  /* 结构化单行日志 */
  .plog-rows {
    display: flex;
    flex-direction: column;
  }

  .plog-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3.5px 16px 3.5px 14px;
    border-left: 2px solid transparent;
    transition: background-color 0.12s ease;

    &:hover {
      background: var(--plog-row-hover);
    }

    &.is-cat-rpc {
      opacity: 0.78;

      &:hover {
        opacity: 1;
      }
    }

    &.is-req-focused {
      background: rgba(56, 189, 248, 0.08);
      border-left-color: #38bdf8;
    }

    &.log-error,
    &.is-cat-error {
      background: rgba(239, 68, 68, 0.055);
      border-left-color: #ef4444;

      &:hover {
        background: rgba(239, 68, 68, 0.095);
      }

      .plog-primary-text {
        color: #fca5a5;
      }
    }

    &.log-warn {
      border-left-color: #f59e0b;

      .plog-primary-text {
        color: #fde68a;
      }
    }

    &.is-group {
      cursor: pointer;
      font-weight: 600;
    }

    &.is-collapsed {
      opacity: 0.82;
    }
  }

  .plog-ts {
    flex-shrink: 0;
    width: 60px;
    font-size: 11px;
    color: #5b677a;
    font-variant-numeric: tabular-nums;
    user-select: text;
  }

  .plog-cat-badge {
    flex-shrink: 0;
    width: 48px;
    text-align: center;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.03em;
    line-height: 17px;
    border-radius: 4px;
    user-select: none;

    &.tone-teal {
      color: #6ee7b7;
      background: rgba(16, 185, 129, 0.14);
    }

    &.tone-blue {
      color: #7dd3fc;
      background: rgba(56, 189, 248, 0.13);
    }

    &.tone-slate {
      color: #94a3b8;
      background: rgba(148, 163, 184, 0.1);
    }

    &.tone-indigo {
      color: #c4b5fd;
      background: rgba(167, 139, 250, 0.14);
    }

    &.tone-amber {
      color: #fcd34d;
      background: rgba(245, 158, 11, 0.16);
    }

    &.tone-red {
      color: #fca5a5;
      background: rgba(239, 68, 68, 0.18);
    }

    &.tone-neutral {
      color: #94a3b8;
      background: rgba(255, 255, 255, 0.06);
    }
  }

  .plog-group-caret {
    flex-shrink: 0;
    width: 12px;
    text-align: center;
    color: #94a3b8;
    font-size: 11px;
  }

  .plog-req-chip {
    flex-shrink: 0;
    padding: 0 6px;
    height: 18px;
    line-height: 16px;
    border-radius: 4px;
    font-family: inherit;
    font-size: 10.5px;
    color: #7c8aa0;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.07);
    cursor: pointer;
    transition: all 0.14s ease;

    &:hover,
    &.is-active {
      color: #7dd3fc;
      background: rgba(56, 189, 248, 0.14);
      border-color: rgba(56, 189, 248, 0.34);
    }
  }

  .plog-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 7px;
    user-select: text;
    word-break: break-word;
  }

  .plog-http-verb {
    font-size: 10.5px;
    font-weight: 700;
    color: #93c5fd;
    letter-spacing: 0.02em;
  }

  .plog-url-host {
    color: #7c8aa0;
  }

  .plog-url-path {
    color: #e2e8f0;
    font-weight: 500;
  }

  .plog-primary-text {
    color: #e2e8f0;
    white-space: pre-wrap;
  }

  .plog-row.is-cat-call .plog-primary-text {
    color: #f1f5f9;
    font-weight: 500;
  }

  .plog-row.is-cat-rpc .plog-primary-text {
    color: #94a3b8;
  }

  .plog-secondary-text {
    color: #8b98ad;
    font-size: 11.5px;
  }

  .plog-meta-chip {
    display: inline-flex;
    align-items: center;
    padding: 0 6px;
    line-height: 17px;
    border-radius: 4px;
    font-size: 10.5px;
    color: #94a3b8;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.06);
  }

  .plog-right-meta {
    flex-shrink: 0;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding-left: 8px;
    font-variant-numeric: tabular-nums;
  }

  .plog-status-pill {
    padding: 0 6px;
    line-height: 17px;
    border-radius: 4px;
    font-size: 10.5px;
    font-weight: 600;

    &.tone-ok {
      color: #6ee7b7;
      background: rgba(16, 185, 129, 0.13);
    }

    &.tone-pending {
      color: #7c8aa0;
      background: rgba(148, 163, 184, 0.09);
      font-weight: 500;
    }

    &.tone-warn {
      color: #fcd34d;
      background: rgba(245, 158, 11, 0.15);
    }

    &.tone-err {
      color: #fca5a5;
      background: rgba(239, 68, 68, 0.18);
    }

    &.tone-neutral {
      color: #94a3b8;
      background: rgba(255, 255, 255, 0.06);
    }
  }

  .plog-duration-pill {
    min-width: 48px;
    text-align: right;
    font-size: 11px;
    color: #7c8aa0;

    &.is-slow {
      color: #fbbf24;
    }

    &.is-very-slow {
      color: #f87171;
      font-weight: 600;
    }
  }

  .plog-scroll-bottom-btn {
    position: absolute;
    right: 20px;
    bottom: 16px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 500;
    color: #e2e8f0;
    background: rgba(22, 28, 40, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(8px);
    cursor: pointer;
    transition: all 0.15s ease;

    &:hover {
      color: #fff;
      border-color: rgba(52, 211, 153, 0.45);
      transform: translateY(-1px);
    }
  }
}

@keyframes plogSpin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
