# CastLink 发布规则

## 源码与构建产物的可恢复性（2026-12-09）

构建完成前，必须保存完整 Git SHA 和实际使用的所有变更、可恢复的持久 Git 引用或经过验证的 Git bundle、独立源码副本，并在临时构建环境之外记录产物的准确 URL/路径、SHA-256、清单、测试结果和回滚记录。发布前验证源码恢复及产物哈希。内部路径、凭据和服务器数据仅存放在获授权的私有位置，不得公开。保留唯一源码和上一可用版本。

[Русский](../../RELEASE_POLICY.md) · [English](../en/RELEASE_POLICY.md) · 简体中文

- `resokol/castlink` 是唯一公开仓库，保存采用 [MIT](../../../LICENSE) 许可证的源码、安装包、校验和及说明。旧地址 `resokol/castlink-releases` 重定向至此；已有 manifest 保留旧地址以兼容现有安装程序。
- `main` 是唯一长期分支，也是 独立受支持产品 `client`、`server-wsl`、`linux` 的构建来源；`server-setup` 为 Legacy，禁用新构建。版本由 `release-tracks.json` 指定。开发使用临时分支和 PR；合并后确认没有独有提交，再删除临时分支。构建前固定已验证的源码 SHA。
- 各产品保留独立版本和标签：`<track>-v<version>-<12-char-sha>`。发布一个产品不要求同时发布其他产品。通用的 `releases/latest` 不代表全部产品的版本；请使用[产品目录](PRODUCTS.md)。
- GitHub Latest 指向最新验证并发布的 Linux 版本。Client、Windows/WSL2 及 Legacy Server Setup 不更改此标记。它仅用作通用展示入口；每个产品的更新和下载仍按各自渠道、确切标签及 SHA256SUMS 选择。
- Client 使用 `windows-desktop-client.yml`；Linux 使用 `easy-setup-packages.yml` 中的 `linux` 渠道。Windows/WSL2 使用独立的 `server-wsl-package.yml` 构建流程；核对准确软件包、manifest、SHA256、对应源码及原生 Windows CI 结果后，单独手动发布稳定 `server-wsl` 标签。正常工作流中禁用新的 Legacy `server-setup` 构建。默认 `publish=false`，验证完成后手动发布。唯一发布目标为 `resokol/castlink`。
- 先准备草稿，包含完整安装包、manifest、SHA256SUMS 和必要的第三方材料。核对内容和校验和后再公开发布，并提供所需的 copyleft 源码及声明。
- 保留已发布标签、文件名、文件字节、校验和及内嵌 build/source ID。迁移发布或修正文档不等于重新构建或更新服务器。不得移动已发布标签，也不得仅为修改说明而替换归档文件。
- 历史 Legacy Server Setup 自带固定的 `CastLink-Linux.tar.gz` 用于 VPS 安装；未经对应 Server Setup 安装包验证，不得替换为独立 Linux 产品的归档。
- 发布说明应列出新增、变更、修复及更新操作。不得宣称未经验证的功能已就绪，也不得把私有开发日志复制到公开说明。
- 同步维护俄语、英语和简体中文文档及语言切换链接。命令、校验和和标识符不翻译；原始许可证和声明不能由译文替代。
