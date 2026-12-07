# Image Vibe Seeker · 调调看图

[English](README.md) | **简体中文**

<p>
  <a href="docs/screenshots/home.png"><img src="docs/screenshots/home.png" alt="主页展示四个图库及当前图库的图片距离分布" width="48%"></a>
  <a href="docs/screenshots/turntable.png"><img src="docs/screenshots/turntable.png" alt="转盘视图按独特程度从高到低展示图库中的图片" width="48%"></a>
</p>

Image Vibe Seeker 是一款简单易用的应用，帮你从新的角度浏览和分析内容丰富多样的海量图库，发现图库中图片之间的关联。

- **图像排行榜。** 按图片在图库中的独特程度排序，找出最与众不同的图片，也能找出与其他图片最相似的那些。通过交互式图表，可以看出这类相似图片在整个图库中有多常见。
- **氛围搜索。** 从图库里选一张图片，或从别处拖入一张参考图，就能找出图库里与它最相似的图片。你也可以输入几个词，找到最匹配的图片。
- **用 Obsidian 打标签。** 用 Markdown 附属文件保存图片笔记，在调调看图或 Obsidian 中都能编辑。你可以从笔记的 YAML 标签导入评分，按分数筛选图库，也可以根据你给相似图片打过的分，预测未评分图片的分数。
- **免费、保护隐私、开源。** 图片保留在原来的文件夹中，图像分析在你的电脑上完成。安装和设置都很简单，直观的界面让你轻松管理和浏览多个大型图库。

## v0.8.0 的变化

### 全新的开始

[![在 YouTube 上观看 Image Vibe Seeker v0.8.0 宣传片](https://i.ytimg.com/vi/k6imWvAiD_E/hqdefault.jpg)](https://youtu.be/k6imWvAiD_E)

我用 Electron 重写了 Image Vibe Seeker，希望给它一个更优雅的界面，也让日常使用更顺手、更可靠。这一版细化了许多日常操作，也为我接下来想做的新功能打下了基础。

- **新增首次设置向导。** 第一次打开应用时，设置向导会带你选择图库文件夹、比较模型并选择运行设备，随后可以自动安装后端和模型，开始为图片建立索引。
- **用标签页管理多个图库。** 你可以从主页切换图库，也可以在不同标签页中分别打开图库，浏览另一个图库时也能保留当前的位置。
- **通知中心。** 查看索引进度和需要处理的任务。一个图库正在同步时，还可以将另一个图库的同步任务加入队列。
- **八种界面语言。** 支持英语、简体中文、西班牙语、日语、法语、德语、俄语和韩语。
- **还有精彩的应用内宣传动画！** 没错，连宣传动画都是实时渲染的。

## 系统要求

| 平台 | 桌面安装包适用系统 | 图片索引计算方式 |
| --- | --- | --- |
| macOS | Apple 芯片 Mac，应用需要 macOS 13 或更高版本 | Apple Metal 或 CPU |
| Windows | Windows 11 x64 | CPU、NVIDIA CUDA，或通过 DirectML 使用配有兼容 DirectX 12 驱动的 AMD 和 Intel 显卡 |
| Linux | 使用 glibc 的 x64 桌面系统，如 Ubuntu 或 Debian | CPU，或使用 NVIDIA 显卡和兼容驱动进行 CUDA 加速 |

**索引所需内存** *（估算值，每批 1 张图片）*

- 默认模型 MobileCLIP 2 S0 约需 **1–2 GB**。
- 最大模型 SigLIP 2 Giant 约需 **10–16 GB**。

CPU 索引使用系统内存。独立显卡使用显存。Apple 芯片使用统一内存。

**存储空间。** 至少 **3 GB** 可用磁盘空间。

## 开始使用

你可以通过以下两种方式使用 Image Vibe Seeker。

- [安装桌面应用](#安装桌面应用)
- [从源码运行](#从源码运行)

### 安装桌面应用

在 [GitHub 发布页](https://github.com/RenWuJun/image-vibe-seeker/releases)查看 v0.8.0 的下载文件。首次安装嵌入后端时，应用会自动准备 Python 环境。

- **macOS（Apple 芯片）：** 打开已签名并通过 Apple 公证的 `Image-Vibe-Seeker-0.8.0-arm64.dmg`，将 Image Vibe Seeker 拖入“应用程序”文件夹。
- **Windows x64：**选择文件名以 `windows-unsigned.exe` 结尾的安装程序。选择仅为当前用户安装（默认），或为此电脑的所有用户安装（需要管理员权限），然后选择安装文件夹。安装完成后，可勾选创建桌面快捷方式，然后选择**打开 Image Vibe Seeker** 或**退出**。如需卸载，请前往 Windows **设置 → 应用 → 安装的应用 → Image Vibe Seeker**。由于尚未签名，SmartScreen 可能会提示无法识别此应用。Windows 11 的智能应用控制或受管理设备的安全策略可能会阻止运行。
- **Linux x64：**Ubuntu 或 Debian 用户可选择 `.deb`，其他打包格式包括 `.AppImage` 和 `.tar.gz`。

### 从源码运行

在此版本的 GitHub 仓库页面选择 **Code → Download ZIP**，下载 Electron 版源码。将整个压缩包解压到打算长期保留的文件夹，再运行里面的启动器。

| 电脑                       | 启动方式                                                  |
| ------------------------ | ----------------------------------------------------- |
| Mac                      | 双击 `Start Image Vibe Seeker.command`。建立索引需要 Apple 芯片。 |
| Windows x64              | 双击 `Start Image Vibe Seeker.cmd`。                     |
| Linux x64 桌面系统（如 Ubuntu） | 在解压后的文件夹中运行 `sh start-image-vibe-seeker.sh`。          |

首次运行时，启动器会自动下载独立的 Node.js 和 Python。使用应用期间请保持终端窗口打开。下次打开同一个启动器即可复用已安装的环境。

### 建立第一个图库

1. 在欢迎页选择语言，然后选择或拖入存放图片的文件夹。
2. 要建立本地图库，选择**演示模式**。SQLite 数据库会保存在图片文件夹中，无需配置服务器。要使用**高级模式**，请连接已安装 pgvector 的 PostgreSQL 服务器。如需为服务器安装扩展，请参阅 [pgvector 安装指南](https://github.com/pgvector/pgvector#installation)。
3. 选择嵌入模型，确认用于计算的设备。保留自动生成嵌入向量和计算距离的选项，然后开始设置。应用会下载模型和后端，为图片建立索引，并计算图片之间的相似程度。
4. 设置完成后，到图片转盘找出图库中最独特的图片，或在 Vibe Search 中输入几个词、拖入一张参考图，试试搜索效果。

## 社区

欢迎加入我们的 [Discord 服务器](https://discord.gg/Z9dC7TmuHe)，分享你的看图心得、反馈问题，或在设置时寻求帮助！

[![通过 GitHub Sponsors 赞助调调看图](docs/badges/github-sponsors.svg)](https://github.com/sponsors/RenWuJun) [![通过 Buy Me a Coffee 请作者喝杯咖啡](docs/badges/buy-me-a-coffee.svg)](https://buymeacoffee.com/wujunren)

## 开发

准备好运行环境后，可使用其中的 Node/npm，或兼容的系统安装：

```sh
npm ci
npm start
npm test
npm run check
```

作者：任无君（Wujun Ren）。采用 [Apache License 2.0](LICENSE)；署名信息见 [NOTICE](NOTICE)。
