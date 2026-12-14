# TouchDot 桌面快捷球

TouchDot 是一个使用 **Tauri v2 + React + Tailwind CSS + Framer Motion** 开发的 Windows/macOS 桌面悬浮球。它平时贴在屏幕边缘，闲置 3 秒后半隐藏；点击后展开为毛玻璃快捷面板。

## 控制中心

点击小球查看本地日期与时间，默认 24 小时制。点右上角设置切换 12 小时制、自动反色或固定外观，退出按钮也在设置内。

- 鼠标停在音量区即可滚轮调节，上滚增大，下滚减小。也可拖动 Wake Slider 或使用方向键。静音时调到非零会恢复声音。
- 点击封面或歌名展开和收起播放器。播放按钮独立操作，切歌时保留展开状态。快捷操作和设置选项使用圆形融合按钮，系统开启减少动态效果时取消滑动。
- 点击歌曲信息展开 Now Playing。Windows 优先显示正在播放的系统媒体会话，支持接入 SMTC 的网易云音乐、Spotify、浏览器等。缺少会话时播放按钮发送系统媒体键。macOS 通过自动化控制 Spotify 和音乐。播放器决定是否提供封面、进度和切歌能力。心形按钮仅作本机标记。
- 铃铛打开 Toast Stack，悬停展开，点击查看全文。应用内记录仅保留最近 30 条。Windows 系统通知需安装带 userNotificationListener 能力的 MSIX 测试包，在铃铛页主动授权。展开面板时每 5 秒读取通知中心，隐藏卡片仅影响本次面板，不会清除原通知。其他版本可查看应用内消息。
- Windows 11 x64 开发测试可在完成 pnpm tauri build 后运行 PowerShell 脚本 `./src-tauri/msix/build.ps1`，需要 Windows SDK。产物 `src-tauri/target/release/TouchDot-notifications-test.msix` 是未签名测试包。

界面改编自 [Bencho](https://bencho.dev/licence) 的 Wake Slider、Liquid Toggle、Now Playing、Toast Stack 和 Magnetic Select，见 [MIT 许可](src/bencho/LICENSE)。

## 基础功能

- 透明、无边框、置顶的 50 × 50 悬浮球
- 拖动后吸附到最近的左右屏幕边缘，闲置后以 30% 不透明度缩进边缘一半
- 336 × 432 弹簧动画控制面板，点击边缘、收起按钮或切换到其他窗口时收起
- 锁屏、系统截图、显示桌面、音量调节
- Windows 游戏模式：面板里的手柄按钮开启 US 英文键盘布局请求、高性能电源方案、防休眠、Win 键拦截与悬浮球鼠标穿透。按 **Ctrl+Alt+G** 退出游戏模式并恢复原状态
- Windows 隐藏任务栏图标；macOS 使用 accessory activation policy 隐藏 Dock 图标

## 液态玻璃

亮背景使用石墨色玻璃，暗背景使用浅色玻璃。TouchDot 定期在窗口外沿附近取少量样点，只将亮度中位数传给界面，不保存或上传图像。图案复杂时，外沿的亮度可能与中心不同。游戏模式中暂停采样。

玻璃边缘由 Canvas 绘制，跟随指针的高光与文字分层。系统开启减少动态效果时会简化动画。macOS 需要已有屏幕录制权限才能采样，系统接口不可用时根据系统外观选择反色。

## 本地运行

先安装 [Node.js](https://nodejs.org/)、[pnpm](https://pnpm.io/installation) 和 [Rust](https://rustup.rs/)。Windows 还需要 Microsoft C++ Build Tools 及 WebView2；macOS 需要 Xcode Command Line Tools。参见 [Tauri 前置条件](https://v2.tauri.app/start/prerequisites/)。

```bash
pnpm install
pnpm tauri dev
```

打包：

```bash
pnpm tauri build
```

在 GitHub 的 [Actions 页面](https://github.com/kaiyee-dev/TouchDot/actions)打开最新一次成功的「Build desktop」，可在页面底部下载 Windows 和 macOS 的打包产物。

## 平台注意事项

- 游戏模式目前仅支持 Windows。开启时悬浮球不再接收鼠标点击，因此请用 **Ctrl+Alt+G** 关闭；若该快捷键已被占用，游戏模式不会开启。
- Windows 游戏模式会在当前用户下临时切换电源方案。若系统未提供高性能方案，TouchDot 尝试复制内置方案，并在退出模式时删除副本。某些游戏可能拒绝输入法切换请求，或不接受普通桌面程序的键盘钩子；此时无法保证英文布局和 Win 键拦截生效。
- 游戏模式目前不包含勿扰模式、蓝牙电量显示、后台进程暂停和自动识别游戏。强制结束 TouchDot 时，电源方案可能无法自动恢复；请正常退出游戏模式。
- macOS 的锁屏与显示桌面快捷操作通过 System Events 调用，首次使用可能需要在「系统设置 → 隐私与安全性 → 辅助功能」中允许 TouchDot。
- macOS 截图调用系统交互式截图工具；Windows 截图调用系统 Snipping Tool。截图文件位置由系统工具决定。
- 各系统对全屏游戏的窗口层级规则不同。TouchDot 的置顶窗口适用于普通桌面窗口；独占全屏游戏中的覆盖效果需要逐游戏验证。
- 多屏幕及不同缩放比例按当前显示器的物理像素计算。插拔显示器后的自动重新定位将在后续版本完善。

## 项目结构

- `src/FloatingBall.tsx`：悬浮球、贴边和面板交互
- `src/style.css`：毛玻璃样式
- `src-tauri/src/lib.rs`：系统快捷操作和音量控制
- `src-tauri/tauri.conf.json`：桌面窗口配置
- `src-tauri/capabilities/ball.json`：窗口 API 权限

## 路线图

- [ ] 跨平台真实设备测试与多显示器热插拔
- [ ] 蓝牙外设电量显示
- [x] Windows 基础游戏模式
- [ ] 勿扰、自动识别游戏和蓝牙电量显示
- [ ] 文件临时中转站
- [ ] 自定义快捷指令

## 许可

MIT，见 [LICENSE](LICENSE)。
