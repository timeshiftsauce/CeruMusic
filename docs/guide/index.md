# CeruMusic 使用教程

澜音可以直接播放[本地音乐](./used/local-music)，也可以通过插件连接 [Navidrome、NAS 上的音乐库或自己的音乐服务账号](./used/nas-music)。

## 1. 软件下载

​ 可直接前往站内 [下载中心](/download) 获取最新安装包（支持自动识别系统架构与 GitHub 代理节点并发测速优选），也可在 [GitHub Releases](https://github.com/timeshiftsauce/CeruMusic/releases) 查看历史版本产物。Android 与 iOS 移动端由下载中心实时检测发布状态（未发布版本时显示待定）。

### Window 安装

由于没有证书原因 **`Window`** 平台可能会出现安装包体误报**危险**。请放心我们的软件都是**开源**在 `Github` 自动化打包的。**具体安装步骤如下**

<img src="../assets/image-20250826214921963.png" alt="image-20250826214921963" style="zoom: 50%;" />如果出现类似图例效果请先点击 **右侧 三个点**

<img src="../assets/image-20250826215101522.png" alt="image-20250826215101522" style="zoom:50%;" />**点击保留**

<img src="../assets/image-20250826215206862.png" alt="image-20250826215206862" style="zoom:50%;" />**点击下拉按钮**

<img src="../assets/image-20250826215251525.png" alt="image-20250826215251525" style="zoom:50%;" />**任然保留**就可以双击打开安装到此教程结束

### Mac OS 系统下载安装

由于同样没有**签名**的原因mac的护栏也会拦截提示安装包损坏

<img src="../assets/3f50d3b838287b4bf1523d0f955fdf37.png" alt="3f50d3b838287b4bf1523d0f955fdf37" style="zoom:50%;" />请不用担心这是典型的签名问题

适用于 macOS 14 Sonoma 及以上版本。

注意：由于我们不提供经过签名的程序包体，因此在安装后首次运行可能会出现 “**澜音** 已损坏” 之类的提示，此时只需打开终端，输入命令

```bash
sudo xattr -r -d com.apple.quarantine /Applications/澜音.app
```

并回车，输入密码再次回车，重新尝试启动程序即可

_要是还有问题可自行在搜索引擎查询由于 。`apple`官方证书需要99刀的价格实在无能为力见谅_ 如果你有能力成为`澜音`的赞助者可联系

- QQ：`2115295703`
- 微信：`cl_wj0623`

### 插件安装

打开「设置 → 插件管理」，从插件市场选择需要的插件，或通过「添加插件 → 本地导入」安装作者提供的 JS 文件。检查插件信息后启用，并按提示配置自己的服务地址或账号。需要联网等能力时，澜音会请求相应权限。

![澜音 v2 插件管理](/plugins/v2/desktop-plugins.png)

_开发界面示意，展示文档演示插件。_

要编写自己的插件，可以从 [v3 入门教程](/guide/plugins/v3/)或 [v2 入门教程](/guide/plugins/v2/quick-start)开始。插件版本和旧格式的导入方式见[兼容说明](/guide/plugins/v3/migration)。

::: details 旧版桌面安装界面（v1 历史资料）
以下截图属于旧 v1 插件系统，新版按钮与兼容方式以当前插件管理为准。

![旧版导入音源界面](../assets/image-20250826221438856.png)

![旧版导入完成后点击使用](../assets/image-20250826221517247.png)
:::
