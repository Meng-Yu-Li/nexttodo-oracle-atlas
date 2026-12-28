# 天机星盘 · 开发维护说明

这个文件给维护者看，不打进插件包。用户安装与设置见 [README.md](README.md)。

## 基本情况

- 类型：功能插件
- 当前版本：1.2.0
- 接口版本：api 1.3
- GitHub 仓库：https://github.com/Meng-Yu-Li/nexttodo-oracle-atlas
- 最新发布包：`..\_发布包\天机星盘-1.2.0.zip`
- 插件简介：把待办排成活星图，计算因果链、关键路径与未来推演。

## 目录说明

- `plugin.json`：插件清单与扩展点。
- `index.html`、`background.html`：主页面与后台页面。
- `icon.svg`、`screenshots/`：图标与市场截图。
- `README.md` / `README.en.md`：中英文用户说明。

## 构建与发布

仓库没有 `package.json`，使用官方 CLI：

```sh
npx @nexttodo/plugin@1.7.0 build
npx @nexttodo/plugin@1.7.0 check dist/plugin.zip --strict
```

更新 `plugin.json` 的 `version` 后提交，打 `vX.Y.Z` 标签推送，由 GitHub Actions 构建 Release。

## 注意事项

- 同步逻辑是重点，改动后台与存储后要检查多设备对账、写入频率和生命周期。
- 主题背景与内容区不要互相遮挡，窄屏和宽屏都要验证。