# 页面、播放器皮肤与播放规则

## 视图与动作

先看用户想从哪里进入功能。侧栏或设置页用 `manifest.ui.pages`。在已有页面加按钮用 `ui.slots` 中宿主支持的槽位。组件视图使用宿主注入的 Vue、TDesign 和音乐组件，`page-extension` 模板已经接好搜索页面和歌单按钮。普通 DOM、独立 React/Vue 应用用 `kind: 'web'`。已有静态站点选择 `web-dist`。由宿主绘制的声明式界面使用 `native`。

以 `page-extension` 的搜索页为例，沿下面的顺序能从一个侧栏入口找到负责业务的源码。

| 位置 | 在模板里找到什么 | 改动时核对什么 |
| --- | --- | --- |
| `manifest.ui.pages` | `mount: 'sidebar'`、`view: 'search'` | 同一个视图也可以给设置页复用。若写了 `when`，用满足条件的账号和音源测试 |
| `manifest.entry.views` | `id: 'search'`、`kind: 'component'`、`module: 'view.search'` | `module` 在顶层 `entries` 映射到 `src/Search.vue` |
| Vue 组件 | 从 `@shiqianjiang/ceru-plugin-sdk/vue` 导入 `useAction`、`useViewState` | 点击按钮调用 `useAction('search')` 返回的函数，处理等待、失败和空结果 |
| Logic | `src/index.ts` 中的 `ctx.actions.register('search', handler)` | 在 `manifest.provides.actions` 声明同名动作。在 handler 中验证输入、访问宿主服务并处理权限 |
| 视图刷新 | Logic 调用 `ctx.ui.views.setState('search', data)` | 第一个参数是 **view ID**。可序列化的展示数据供页面订阅。凭据和仅本轮有效的引用保存在 Logic |

需要保存用户偏好时，在动作里通过 `ctx.storage` 读写本插件的持久数据，首次打开或重进页面时从存储恢复。需要复用搜索结果发起播放时，可沿用模板的做法，在 Logic 保存 `key → ref` 映射，界面提交本轮条目的 key。切换查询后让旧 key 失效，避免点击旧结果播放另一首歌。可在侧栏和设置分别打开同一页，验证它们的状态和错误反馈。[带持久存储的计数器源码](https://github.com/timeshiftsauce/CeruMusic/tree/main/docs/public/plugins/v3/tutorial/counter)

## 播放器皮肤

`player-skin` 的 `ui.regions` 将区域契约绑定到组件视图，`ui.skins` 把多个区域组合成一套皮肤。依需求只保留要替换的区域。修改封面时从 `src/Artwork.vue` 的 `useRegion('player.artwork')` 读取宿主提供的曲目和封面。逐字歌词、频谱、动画帧使用该区域提供的数据和 SDK 方法。自定义设置从渲染函数或 `computed` 中读取，让界面能响应用户的修改。

在有本地歌曲的澜音中打开播放页的「个性化」，选择该区域。验收时换一首歌、切换窗口大小、切回默认皮肤。若不显示，检查区域 ID 与版本、`ui.regions` 引用的视图及桌面是否实现该区域。普通页面和皮肤区域收到的上下文不同。[区域与组件用法](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/v3.0.1/docs/REGIONS-AND-SKINS.md)

## 播放 Hook 与事件

要改变一次操作，用 `ctx.hooks.on`。只想知道最终结果，可订阅对应的完成事件，例如 `player.play:done`。先核对该操作的拦截权限、是否允许取消、参数和时限。播放与队列拦截模板使用 `player.intercept`。只观察播放结果时，按事件所需能力声明权限。[操作契约表](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/v3.0.1/docs/OPERATIONS.md)

例如在 `playback-hook` 的 `definePlugin` 回调内替换已有的 `queue.add` 处理器。把标题以「[优先]」开头的歌曲放到下一首，其余沿用宿主行为。

```ts
ctx.hooks.on('queue.add', async (op, next) => {
  if (op.input.tracks.some(track => track.title.startsWith('[优先]'))) {
    await next({ ...op.input, position: 'next' })
  }
})
```

从模板的 `tests/hooks.json` 复制一个 `queue.add` 场景，修改标题和期望位置与新规则一致。保留一个同输入但 `granted: false` 的场景，再测普通标题。运行 `npm test`，检查下游收到的位置与执行次数。修改示例前缀后同步更新测试中原前缀的预期。

需要改写时让 `next(newInput)` 执行下游，可取消的操作可调用 `op.preventDefault()`。同一回调里再次主动发起被拦截的操作会导致重复处理。桌面联调时从用户实际的点播或入队入口触发，核对管理设置中的授权、暂停状态和操作记录。离线测试验证回调逻辑，桌面复验覆盖用户入口。[Hook 调试指南](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/v3.0.1/docs/HOOKS-AND-EVENTS.md)
