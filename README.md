# skill-switch

OpenCode 2.6.3 服务端插件。按全局 ~/.agents/.skill-lock.json 中的 owner/repo 开关模型的技能权限。安装和更新仍交给 npx skills。

## 从 GitHub 安装

在 OpenCode v2 的 `opencode.json` 中将以下条目追加到已有的 `plugins` 数组，保留其他配置。

```json
{
  "plugins": [
    "git+https://github.com/donnieYeh/opencode-skill-switch.git"
  ]
}
```

如果之前使用本地安装脚本，请先将旧的 `plugins/skill-switch` 移出插件目录，避免重复加载。重新加载 OpenCode 后，在聊天框运行 `/skill-switch`。插件读取 [skills CLI](https://github.com/vercel-labs/skills) 的全局安装记录，例如 `npx skills add mattpocock/skills -g -a opencode`。

Git 安装只注册服务端插件。可选的终端命令需要 Node.js，在本仓库的本地副本中运行 `npm ci` 后执行 `node cli.js list`，或将 `~/.local/bin/skill-switch` 链接到该副本的 `cli.js`。

## 使用方法

在 OpenChamber 聊天输入框发送 `/skill-switch`，在弹出的多选表单里勾选要开启的仓库，取消勾选要关闭的仓库，最后提交。默认勾选当前开启的仓库，按技能数从多到少排列。取消表单不会改动设置。全局开关适用于没有单独覆盖该仓库的项目。插件重载后请重新打开菜单。

### 项目开关

发送 **`/skill-switch project`** 打开当前项目的菜单。列表仍是全局安装的技能仓库，勾选状态反映本项目的实际设置。默认跟随全局。改动某项后，仅该项在本项目覆盖全局设置。改回全局值会移除该项覆盖。选择与全局碰巧一致的已有覆盖时，可用显式 on/off 命令重新同步。

| 命令 | 作用 |
|---|---|
| `/skill-switch project list` | 查看本项目开关 |
| `/skill-switch project on mattpocock/skills` | 仅在本项目开启 Matt |
| `/skill-switch project off mattpocock/skills` | 仅在本项目关闭 Matt |
| `/skill-switch project explain` | 按项目状态介绍仓库 |
| `/skill-switch project reset` | 清除本项目所有覆盖，恢复跟随全局 |

项目设置使用 OpenCode 原生的 `permissions` 数组，写在项目根目录的 `opencode.jsonc`。OpenCode 2.6.3 会合并同目录下的 `opencode.json` 与 `opencode.jsonc`。插件保留前者不动。关闭一个仓库会为每个已登记技能写入一条原生规则，例如：

```jsonc
{
  "permissions": [
    /* skill-switch: mattpocock/skills */ {"action":"skill","resource":"tdd","effect":"deny"}
  ]
}
```

项目单独开启全局关闭的仓库时写入 `allow`。OpenCode 按顺序匹配权限，插件将规则放在数组开头，同一数组中后续的手写规则仍可生效。项目权限可能覆盖用户级权限。单项策略和 Agent 规则仍可能限制使用。列表显示的是仓库开关，不能代表每个技能的最终权限。

注释用于识别仓库。请保留它们，删除标记的规则将被视为手写规则。重置只清理带标记的规则。插件创建的配置若仅剩空模板会被移除。项目移动时带上配置即可，提交到 Git 后也会影响其他使用者。**即使停用插件，OpenCode 仍会执行配置里的原生规则**。需要撤销时先运行 `/skill-switch project reset`。

从 v0.5.0 起不再读取或写入旧的用户目录项目哈希文件。旧版用户可通过项目菜单重新设置。插件不写入软链接配置或格式错误的文件。

终端中 `skill-switch project` 显示列表，按最近的 Git 根目录或当前目录识别项目。补全仍可能列出被禁用的技能。

### 仓库介绍

在聊天中发送 **`/skill-switch explain`**，让当前会话的模型用一句中文介绍每个仓库。表格会列出完整仓库名、ON/OFF、技能数量和用途，包含已关闭的仓库。介绍依据本机登记的技能名和简短描述，可能无法涵盖上游仓库的全部功能。此命令会将这些信息发送给当前模型，消耗模型额度，不调用技能或更改开关。

也可以直接输入以下命令。

```text
/skill-switch list
/skill-switch off mattpocock/skills
/skill-switch on mattpocock/skills
```

终端去掉开头的斜杠即可。命令用 synthetic 消息返回状态，不主动调用模型。部分客户端会等到下一轮才展示消息，终端可以立即查看。列表数字是锁文件登记数，ON 仅代表没有仓库级禁用。

## 行为与限制

- 默认全开。每个全局关闭的来源对应一个 ~/.local/state/opencode/skill-switch/*.off 文件。不修改 opencode.json、锁文件、技能文件和单项权限。重启后保留状态。其他项目及终端操作约两秒同步。
- 只处理全局锁文件中 owner/repo 来源、已安装且 ID 由英文字母、数字、点、下划线或连字符组成的技能。按 ID 施加权限，同名项目技能也会被限制。Superpowers 和未登记的个人技能不按仓库管理。
- 内置 Agent 的权限在加载时追加。自定义 Agent 可能仍能看到技能介绍，模型调用时另有权限检查。开启后仍遵循原有权限。显式手动加载、文件读取、已进入上下文的内容以及设置页库存不受此开关控制。要排除旧上下文请新开会话。
- 作用于当前用户的 OpenCode 各项目。共享服务的用户也会受到影响。锁文件丢失或格式错误时无法匹配来源，不应依赖它做安全隔离。
- 已用独立 HOME、OpenCode 2.6.3 和本地模拟模型验证 build 的关闭、恢复及自定义 Agent 的拒绝。单元测试运行 node --test test.mjs。

## 本地复制安装（可选）

仅在没有配置 Git 安装时，从本仓库根目录执行以下命令。更新源码后再次执行即可。

```sh
./install.sh
skill-switch list
```

脚本用 npm 安装锁定的依赖，将运行文件复制到 `~/.config/opencode/plugins/skill-switch/`，支持 `XDG_CONFIG_HOME`。首次执行会将旧的插件软链接替换为实体目录。终端入口 `~/.local/bin/skill-switch` 链接到安装副本中的 `cli.js`。修改源码后需重新安装，已有仓库开关状态会保留。

每次安装都从空目录构建，再用 GNU mv 的 `--exchange` 整体替换已有目录。旧目录中的额外文件（含隐藏文件）会清除，请只在源码目录维护修改。复制失败时原安装保持不变。

卸载时移除终端链接和安装目录，必要时重新加载 OpenCode。停用插件后全局开关暂停生效，项目原生权限仍然有效。
