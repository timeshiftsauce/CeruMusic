# 音源、账号与歌单

## 搜索、解析与歌词

在 `manifest.provides.providers` 声明 Provider ID 和协议，在 Logic 用同一个 ID 调用 `ctx.providers.register`。澜音自带搜索页可以直接消费 Provider。以 `source` 模板的 `catalog` 为例，按已实现功能保留下列协议。

| 协议 | 实现 | 返回给宿主 |
| --- | --- | --- |
| `music.search@1` | `tracks.search(request, operation)` | `{ items, nextCursor? }`，每项有稳定引用、标题和展示数据 |
| `music.resolve@1` | `tracks.resolve(ref, quality, operation)` | 成功为 `{ ok: true, url }`，资源不可用时返回 `ctx.playback.failure({ code, message })` |
| `music.lyrics@1` | `tracks.lyrics(ref, operation)` | `{ format: 'crlyric', version: 1, track: ref, offsetMs: 0, lines }`，行和逐字时间均为毫秒 |

例如，要交付一个只搜索本地曲目的插件，在 `source` 工程的清单里保留 `catalog` 和 `music.search@1`，保留逻辑模块映射，移除演示的 `hello` 动作、`onCommand:hello` 激活项和无关的首页栏目。以下是可直接替换的 `src/index.ts`。搜「晨光」应返回两条，搜「许遥」只返回一条。

```ts
import { definePlugin } from '@shiqianjiang/ceru-plugin-sdk'

const songs = [
  { id: 'morning-lin', title: '晨光', artist: '林舟' },
  { id: 'morning-xu', title: '晨光', artist: '许遥' },
]

export default definePlugin((ctx) => {
  ctx.providers.register('catalog', {
    tracks: {
      async search({ query, limit, cursor }) {
        const keyword = query.trim().toLowerCase()
        if (!keyword) return { items: [] }
        const matches = songs.filter(song =>
          [song.title, song.artist].some(value => value.toLowerCase().includes(keyword))
        )
        const start = Number(cursor ?? 0)
        if (!Number.isSafeInteger(start) || start < 0 || limit < 1) return { items: [] }
        const page = matches.slice(start, start + limit)
        const end = start + page.length
        return {
          items: page.map(song => ({
            ref: { pluginId: ctx.plugin.id, providerId: 'catalog', kind: 'track' as const, id: song.id },
            title: song.title,
            metadata: { artists: [song.artist] },
            playable: false,
            capabilities: [],
          })),
          ...(end < matches.length ? { nextCursor: String(end) } : {}),
        }
      },
    },
  })
})
```

接入真实曲库时按调用顺序处理数据。

1. 搜索时验证响应再映射 `items`。用平台稳定歌曲 ID 区分同名曲目。私有库的引用绑定本插件，账号私有资源另带 `connectionId`。同平台各插件都认识的公共 ID 才使用 `scope: 'provider'`，并省略连接 ID。跨插件路由时目标解析器只能依赖公共引用字段。
2. 把宿主的 `limit`、`cursor` 映射到服务分页。首次搜索从第一页开始，有下一页才返回新的 `nextCursor`，最后一页省略。快速换词、换来源或换账号时丢弃旧查询的迟到结果。用同名不同 ID 的两首歌检查去重和排序。
3. 点播时再用 `ref.id` 和请求音质换取该首歌的可播放地址。`metadata.qualities`、清单里的音质和解析器接收的音质应使用相同标识。时长填毫秒，已知文件大小填字节。失败时给出原因，例如本地演示缺少试听文件可返回 `ctx.playback.failure({ code: 'UNSUPPORTED', message: '此曲仅提供元数据' })`。
4. 返回歌词时保留同一个 `ref`，无歌词时返回空 `lines`。用已知音频核对时长、实际播放内容、逐行切换时间和拖动进度后的同步。

公网 HTTP 在 `manifest.uses.permissions` 声明如 `{ "key": "catalog-http", "name": "network.request", "reason": "查询用户选择的曲库" }`。Logic 可用 `ctx.http.create({ baseURL, permissionKey: 'catalog-http', requestPermission: true })` 建立客户端。通过 `client.get(path, { query, operation })` 传参，检查服务实际返回的数据。底层 `ctx.http.request` 返回体在 `body`，客户端 `client.request` 的数据在 `data`。localhost 或局域网服务还需要 `network.private`。按需求处理非成功状态、空列表、超时与取消。[网络与分页](https://github.com/timeshiftsauce/CeruMusic/blob/main/docs/guide/plugins/v3/network.md) · [歌曲与歌词](https://github.com/timeshiftsauce/CeruMusic/blob/main/docs/guide/plugins/v3/media.md)

## 账号连接

在 `provides.accounts` 声明账号 ID、`loginMethods` 和实际提供的 `capabilities`，在 `ctx.accounts.register(id, implementation)` 注册同一 ID。想做个人歌单时先跑通 `connected-library` 的本地表单。需要二维码时看 `account-qrcode` 的 `login` 和 `poll`。

- 用 `ctx.accounts.current(id)` 读取当前连接和过期状态。集合回调按 `account.id` 区分连接，Provider 按 `operation.connectionId` 取本次操作的连接。账号切换后，确保正在返回的收藏或歌单仍属于发起请求的账号。
- `auth.qrcode` 可接收二维码图片或登录 URL。轮询区分 `waiting`、`scanned`、`expired` 和 `done`，平台确认成功后才完成登录。取消时结束本次会话。网页登录与 OAuth 的字段按当前 SDK 的 `auth.browser`、`auth.oauth` 签名填写。
- 带凭据的业务请求给 `ctx.http.request` 传 `credential: account.credential` 和 `operation`。绑定的 HTTPS origin 与 `credentials.use` 的授权范围要吻合。凭据由宿主管理，只向页面传展示数据。服务明确返回登录失效时再按本次请求的连接和凭据句柄上报。
- 用两个测试账号依次登录、切换、退出。取消登录后应保持原状态。切换后收藏、历史和歌单应随账号改变。仅有演示账号时标记实际平台登录尚待验证。[账号 API 与权限](https://github.com/CeruMusic/CeruMusic-Plugin-Cli/blob/v3.0.1/docs/ACCOUNTS.md)

## 导入歌单

`importer` 模板向宿主现有导入窗口提供数据。在 `provides.importers` 声明 ID，用 `ctx.playlistImporters.register(id, { getTracks })` 注册。需要从插件按钮唤起该窗口时，调用 `ctx.ui.playlistImport.open({ importerId: id })`。

`getTracks(request, operation)` 从 `request.value` 取得输入，使用 `request.limit`、`request.cursor` 分页，返回 `{ name, items, nextCursor?, totalEstimate? }`。在真实歌单中按资源身份识别重复项，保留原有顺序。让宿主负责选择导入目标和写入。

原模板可粘贴 `晨光，夜行，晨光`，应依次得到「晨光」「夜行」。接入真实曲库后，再测试跨页边界、同名不同 ID 和不支持的链接。若插件已有一批曲目，要让用户选目标歌单，另查 `ctx.library.playlists.import` 的 `requestId` 与取消结果。[歌单导入](https://github.com/timeshiftsauce/CeruMusic/blob/main/docs/guide/plugins/v3/importer.md)
