# 发布指南（npm stable）

本仓库的 `@dreamerbird` 包通过 GitHub Actions 自动发布到 npm。触发方式是推送版本 tag。

## 发布范围

`scripts/publishablePackages.mjs` 是唯一清单。当前包含 9 个包：dataverse、saaz、core、workbench、react、r3f、theatric、browser-bundles、workbench-bridge。

场景编辑器和原生建模内核随 `@dreamerbird/workbench` 分发。完成仓库构建后，运行 `node scripts/check-modeling-package.mjs`，在独立宿主中验证安装包、公开类型、Worker、WASM 和静态副本。具体环境和结果见[建模包验收](../verification/2026-12-14-m4-packaging.md)。

标了 `private: true` 的包发布脚本会直接报错，不会静默跳过。

## 发版步骤

1. 决定统一版本号。即使只有一个包有改动，也将清单中 9 个公开包的 `package.json` 同步更新到该版本。
2. 提交 bump，确认工作区干净。
3. 本地演练（只读，不发布）：

   ```bash
   node scripts/stable-release.mjs --dry-run --tag v1.0.1
   ```

   检查输出的 `publishing` 清单是否符合预期；已存在于 npm 的版本会列入 `skipping`。

4. 打 tag 并推送：

   ```bash
   git tag v1.0.1
   git push origin main refs/tags/v1.0.1
   ```

5. 在 GitHub Actions 的 `Release` 工作流盯结果。流水线：安装 → 全量构建 → typecheck → agent 相关包测试 → 发布。

## 语义保证

- **版本校验**：所有公开包必须使用同一版本号。发布 tag 必须采用 `v主.次.补丁` 格式，并匹配这个统一版本号。
- **幂等**：发布前逐一查询 npm，已存在的版本跳过。发布中途失败时修复后重跑同一 tag 即可，已成功的包不会重发。
- **失败止步**：任一包发布失败，工作流失败并列出本次已发布的包。

## 前置配置（一次性）

- 仓库 secret `NPM_TOKEN`：npm 的 **Automation（免二次认证）** token，需要对 `@dreamerbird` scope 有发布权限。配置方式：`gh secret set NPM_TOKEN` 或仓库 Settings → Secrets。工作流里 actions/setup-node 的 `registry-url` 会把它写进 `~/.npmrc`，`pnpm publish` 直接读取。⚠️ 如果账号开了安全密钥（passkey）两步验证，普通 token 发布时 npm 会要求按安全密钥；脚本已带发后查证兜底（20 分钟轮询窗口，全新包名的 npm 异步索引实测要 ~7.5 分钟），但正确做法是直接用 Automation 类型 token（granular token 则需勾选 bypass 2FA）。
- npm 上 scoped 包首次发布为 public 由脚本的 `--access public` 处理，无需手动设置。

## 其他发布通道

- **insiders 预发布**：`.github/workflows/release-insiders.yml`（PR 评论 `/release insiders`）。注意：它引用的 `scripts/prerelease.mjs` 目前不存在于本 fork，且使用 buildjet 运行器——该通道在当前仓库处于不可用状态，需要时另行修复。
- 正式发布不使用 insiders 的版本号机制（`-insiders.<hash>` 后缀），stable 版本号永远是干净的 `x.y.z`。

## 本地手动发布（应急）

CI 不可用时的后门：

```bash
# 临时认证(发完记得撤掉)
echo "//registry.npmjs.org/:_authToken=<npm token>" >> ~/.npmrc
node scripts/stable-release.mjs   # 无 --dry-run
```

发完从 `~/.npmrc` 删掉那行 token，避免长期留在本机配置里。
