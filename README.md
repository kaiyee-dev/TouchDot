# TouchDot 桌面快捷球

TouchDot 是一个使用 **Tauri v2 + React + Tailwind CSS + Framer Motion** 开发的 Windows/macOS 桌面悬浮球。它平时贴在屏幕边缘，闲置 3 秒后半隐藏；点击后展开为毛玻璃快捷面板。

## MVP 功能

- 透明、无边框、置顶的 50 × 50 悬浮球
- 拖动后吸附到最近的左右屏幕边缘，闲置后以 30% 不透明度缩进边缘一半
- 280 × 280 弹簧动画控制面板；点击空白处、收起按钮或切换到其他窗口时收起，面板顶部可退出程序
- 锁屏、静音、系统截图、显示桌面、音量调节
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
