# 更新、安装与还原

本文说明怎样把本机构建的 TheRSS 安装为 `~/Applications/TheRSS Dev.app`，以及出错时怎样还原。下面用“数据文件夹”表示 `~/Library/Application Support/therss/`。

## 先决定用哪一种

| 目的                         | 命令                                                  |
| ---------------------------- | ----------------------------------------------------- |
| 开发时查看界面，使用模拟数据 | `npm run trial:unified`                               |
| 单独试用，不影响已安装的应用 | `npm run package:test`，见[测试包](#测试包)           |
| 构建并安装                   | `npm run install:local`                               |
| 安装已经检查过的那一个包     | `node scripts/install-local-beta.mjs --expect=<指纹>` |
| 从 GitHub 更新并安装         | `npm run update:local`                                |

`npm run install:local` 会重新打包。已经对某个包做过检查时，不要用它；用带 `--expect` 的命令，它只安装指纹相同的包。

## 安装之前

按这个顺序做。核对之后到安装结束，不再打开任何副本。

1. **先看有没有数据库并记录。** 看数据文件夹中是否有 `therss.sqlite`：

   ```bash
   ls -l "$HOME/Library/Application Support/therss/therss.sqlite"
   ```

   没有时记下“没有数据库”，不要打开现在的应用，因为启动会新建数据库。有数据库时，在现在的应用中记下收藏数、一条摘记和已选的文件夹，用于安装后核对。

2. **再停用。** 退出 TheRSS 的所有副本，停用使用它的 MCP 客户端。MCP 停用到安装后的核对全部结束。独立的测试包 `TheRSS Test.app` 使用另外的数据，可以继续运行。
3. **最后核对。** 两条命令都应该没有输出。第一条只列出程序的路径，不显示参数，也不列出测试包；第二条只查存在的数据库文件：

   ```bash
   ps -wwaxo pid=,comm= | grep -E '/Contents/MacOS/TheRSS( Helper.*)?[[:space:]]*$'
   ```

   ```bash
   for name in therss.sqlite therss.sqlite-wal therss.sqlite-shm therss.sqlite-journal; do
     file="$HOME/Library/Application Support/therss/$name"
     if [ -e "$file" ]; then lsof -- "$file"; fi
   done
   ```

   第一条看不到由其他程序运行的 MCP，第二条能看到它打开的数据库。有输出时，正常退出那个程序，再从第 3 步重做，不要强制结束。

### 从早于 0.5.0 的版本升级

第一次打开时，基础结构的迁移按原来的版本不同：

- **0.5.0 及以后：** 这一步只增加新表，原有的行不变。
- **更早的版本：** 这一步会重建几张表，并删除已经撤回的账户同步表。应用不为它另做备份，**安装脚本保存的数据库备份是唯一的还原点**。因此必须用安装脚本升级，不要直接替换应用，并保留这份备份。

迁移之后，启动时还会收尾上次没有完成的知识库写入。没有完成的提升：原来的行保留，另外追加一条 `partial`。没有完成的采集：原来的行从 `running` 改为 `partial`。

## 安装脚本做什么

1. 核对数据文件夹、数据库和伴随文件（`-wal`、`-shm`、`-journal`）属于当前用户，且不是链接。
2. 建立 `install.lock`，防止两次安装同时进行。
3. 计算应用包的指纹（文件内容、执行权限和符号链接）。与 `--expect` 不同时停止。与已安装的应用相同时也停止；确实需要重装时加 `--force`。已安装应用的指纹在换包之前写入 `install.lock`，名称是 `previousBundleSha256`；首次安装时为 `null`。
4. 有数据库时，把备份写入 `backups/`，再重新打开备份，核对完整性和每个表的行数。`backups/` 只允许当前用户访问；其他人的权限过宽时，脚本会收紧它。
5. 把新应用复制到 `~/Applications/.TheRSS Dev.installing-<pid>/` 并核对。
6. 再次核对旧应用的指纹，与 `install.lock` 中的不同时停止，此时旧应用还没有移动。然后把旧应用改名为 `TheRSS Dev.backup-<时间>.app`，再把新应用移到 `TheRSS Dev.app`。
7. 再次核对新应用、保留的旧应用和数据库，在 `install-receipts/` 写入回执。保留的旧应用与锁中的指纹不同时，不移动任何应用，保留锁并停止。回执记录版本、新旧应用的指纹、旧应用和数据库备份的位置。

备份没有通过核对时，不会替换应用。替换途中失败时，脚本把旧应用移回原名；已经放好的新应用改名为 `TheRSS Dev.failed-<时间>.app` 保留。脚本不删除旧应用和旧备份。

`npm run update:local` 要求工作树干净，依次执行 `git pull --ff-only`、`npm ci`、`npm run check` 和 `npm run install:local`，任何一步失败都停止。

## 安装之后

**先核对文件，再打开应用。** 任何一项不符合就停止，不要打开新应用，按[还原](#还原)处理。

1. 安装命令的退出码为 0，`install.lock` 已经不在。
2. 打开安装命令最后显示的回执，与实际文件对照：

   | 回执中的字段            | 应该是                                                                          |
   | ----------------------- | ------------------------------------------------------------------------------- |
   | `status`                | `completed`                                                                     |
   | `applicationVersion`    | 要安装的版本                                                                    |
   | `sourceBundleSha256`    | 安装前检查过的指纹                                                              |
   | `installedBundleSha256` | 与上一项相同，也与 `TheRSS Dev.app` 现在的指纹相同                              |
   | `previousApp`           | 本次保留的旧应用，文件存在；首次安装为 `null`                                   |
   | `previousBundleSha256`  | 与 `previousApp` 现在的指纹相同；首次安装为 `null`                              |
   | `databaseBackup`        | 本次的备份，文件存在，[核对](#数据库损坏)结果为 `ok`；原来没有数据库时为 `null` |

   在项目文件夹中用这条命令计算一个应用现在的指纹。它只读取文件，不打开应用：

   ```bash
   node scripts/print-app-fingerprint.mjs "$HOME/Applications/TheRSS Dev.app"
   ```

然后打开 `~/Applications/TheRSS Dev.app`。每次只打开一个副本，先退出它再打开下一个。

3. 重新构建的应用可能使 macOS 再次询问钥匙串 `therss Safe Storage`。模型密钥的密文保存在数据库中，钥匙串中的这个项目保存解开密文的保护密钥。
4. 第一次建立资料库时，`backups/` 中会多一个 `therss-before-library-*`。原来没有数据库，或资料库以前已经建立时，不会有新的文件。
5. 对照安装之前的记录，并查看已选的文件夹。同一篇论文会合并，所以从 0.5.0 或更早的版本升级时，收藏的数量可以变少，内容都应该在。
6. 退出，再打开一次，确认正常。

到这里就可以恢复 MCP 客户端。**想先确认能够退回时**，再走一次往返；它只适用于保留的旧应用是 0.5.0 或更新的版本。每一步都对照安装之前的记录，MCP 一直停用到最后：

7. 退出新版本。核对回执中 `previousApp` 现在的指纹等于 `previousBundleSha256`。再打开它一次，核对收藏、摘记和设置，然后退出。
8. 打开 `TheRSS Dev.app`，再核对一次。最后恢复 MCP 客户端。

往返之后，仍要保留 `previousApp`，直到确认不再需要退回。

## 还原

先停用全部副本和 MCP，再做[安装之前](#安装之前)第 3 步的核对。还原完成之前不打开任何副本。

只使用**这一次安装**的文件，不要按“最近”选择。本次的时间见回执的 `completedAt`；没有回执时见 `install.lock` 中的 `startedAt`。任何一步都不删除旧文件。时间不明、回执或锁的内容残缺、不能确认旧应用的指纹，或任何一步失败时，**保留现场并停止**，不要移动锁，也不要再次安装。

### 退回上一个版本

没有在新旧版本之间切换的设置。需要以前的版本时，装回安装脚本保留的应用。0.6.0 和 0.7.0 都没有发布；没有保留旧应用时，最近的已发布版本是 [0.5.0](https://github.com/dtjgp/TheRSS/releases/tag/v0.5.0)。

1. 退出全部副本并停用 MCP。核对本次回执的 `previousApp` 存在，并且它现在的指纹等于 `previousBundleSha256`。**旧应用不存在，或指纹不同，就停止，** 不移动任何应用。
2. 按下一节的步骤，把新应用移到新位置保留，把旧应用改回原名，再核对指纹。
3. 按旧应用的版本处理数据库，然后打开它，核对收藏和设置：
   - **0.6.0：** 不还原。0.7.0 没有改变数据库的表、列和资料库版本，两个版本可以使用同一份数据。
   - **0.5.0：** 不还原。它能继续读写自己的表，但没有资料库，所以不显示以后新增的摘记、项目和待读。这些内容仍在数据库中，再装新版本时可以看到。
   - **更早的版本：** 升级时重建过几张表，所以在打开旧应用之前，按[数据库损坏](#数据库损坏)的步骤还原本次的备份。备份之后的改动会丢失。
4. 最后恢复 MCP 客户端。

退回之后有两项预期的差别：启动时会收尾没有完成的知识库写入；在 0.7.0 中刷新过的来源条目，保留 0.7.0 计算的排序分数。还原过数据库时没有第二项。

### 新应用不能启动

本次回执有效时用这一节。不需要还原数据库。

1. 确认回执中的 `previousApp` 存在，它现在的指纹等于 `previousBundleSha256`。两项都为 `null` 表示首次安装，没有旧应用可以还原；旧应用不存在或指纹不同时停止。**在这一步之前不要移走 `TheRSS Dev.app`。**
2. 依次运行下一节第 5 步的“移存”和“改回”命令。`<startedAt>` 用回执的 `completedAt`，`<旧指纹>` 用回执的 `previousBundleSha256`。

### 残留的 `install.lock` 或没有回执

安装正常结束，或失败但旧应用已经复原时，脚本会移走锁。**不能确认旧应用已经回到原来的位置时，脚本有意保留它**，防止再装一次而覆盖现场。安装进程被强制结束时，它也会留下。这时 `TheRSS Dev.app` 存在，不表示它是旧应用：它可能是没有通过核对的新应用。

1. 查看锁，记下 `pid`、`startedAt` 和 `previousBundleSha256`：

   ```bash
   cat "$HOME/Library/Application Support/therss/install.lock"
   ```

2. 确认安装进程已经停止。把 `<pid>` 换成上面的数字：

   ```bash
   ps -p <pid> -o pid=,lstart=,comm=
   pgrep -f '(install|update)-local-beta'
   ```

   第二条命令必须没有输出。第一条命令没有列出进程，表示它已经停止；列出的是与安装无关的程序，表示这个编号已被重新使用。进程还在运行时，等它结束，不要移动锁。

3. 看 `install-receipts/install-<startedAt>.json`。文件存在、内容完整、`status` 为 `completed`，才是有效回执。
4. 只按下表中符合的一行处理。“原路径”是 `~/Applications/TheRSS Dev.app`，“旧包”是本次的 `~/Applications/TheRSS Dev.backup-<startedAt>.app`，“旧指纹”是锁中的 `previousBundleSha256`。命令见第 5 步。

   | 有效回执 | 原路径 | 旧包                   | 锁中的旧指纹                   | 处理                                                                                                                                                                                                                                                     |
   | -------- | ------ | ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | 有       | 存在   | 存在；首次安装时不存在 | 有；首次安装时为 `null`        | 安装已经完成。[安装之后](#安装之后)第 2 步的各项都相符，并且锁的 `startedAt`、旧指纹与回执的 `completedAt`、`previousBundleSha256` 相同时，只移走锁。只有回执的 `previousApp` 和 `previousBundleSha256` 都为 `null` 时，才不核对旧包。任何一项不符就停止 |
   | 没有     | 不存在 | 存在                   | 有                             | 核对旧包等于旧指纹，改回，移走锁                                                                                                                                                                                                                         |
   | 没有     | 存在   | 存在                   | 有                             | 原路径上是没有确认的应用。核对旧包等于旧指纹，移存，改回，移走锁                                                                                                                                                                                         |
   | 没有     | 存在   | 不存在                 | 有                             | 核对原路径等于旧指纹：旧应用没有离开或已经复原，只移走锁                                                                                                                                                                                                 |
   | 没有     | 存在   | 不存在                 | 锁的其他内容完整，只没有这一项 | 安装在换包之前停止，应用没有改变，只移走锁                                                                                                                                                                                                               |
   | 没有     | 存在   | 不存在                 | `null`                         | **首次安装**，没有旧应用可以还原。移存，移走锁，再重新安装                                                                                                                                                                                               |
   | 没有     | 不存在 | 不存在                 | `null` 或没有这一项            | 首次安装，还没有放好应用。移走锁，再重新安装                                                                                                                                                                                                             |
   | 其他组合 |        |                        |                                | 保留现场并停止                                                                                                                                                                                                                                           |

   **没有锁也没有有效回执时，时间和旧指纹都不明，同样保留现场并停止。**

5. 命令都使用完整路径，可以在任何文件夹中运行。替换 `<…>` 的内容，每次运行一组；**一组没有显示“完成”就停止**，不运行下一组，不移动锁。

   核对一个应用的指纹：

   ```bash
   test "$(node "<项目文件夹>/scripts/print-app-fingerprint.mjs" "<应用的完整路径>")" = "<应有的指纹>" &&
     echo "完成：指纹相同"
   ```

   移存原路径上的应用：

   ```bash
   mkdir "$HOME/Applications/kept-unconfirmed-<startedAt>" &&
     mv -n "$HOME/Applications/TheRSS Dev.app" "$HOME/Applications/kept-unconfirmed-<startedAt>/" &&
     test ! -e "$HOME/Applications/TheRSS Dev.app" &&
     echo "完成：已移存"
   ```

   改回旧包，并再核对一次：

   ```bash
   test ! -e "$HOME/Applications/TheRSS Dev.app" &&
     mv -n "$HOME/Applications/TheRSS Dev.backup-<startedAt>.app" "$HOME/Applications/TheRSS Dev.app" &&
     test "$(node "<项目文件夹>/scripts/print-app-fingerprint.mjs" "$HOME/Applications/TheRSS Dev.app")" = "<旧指纹>" &&
     echo "完成：已改回"
   ```

   最后移走锁。它移到一个新文件夹保留，不删除：

   ```bash
   mkdir "$HOME/Library/Application Support/therss/kept-install-lock-<startedAt>" &&
     mv -n "$HOME/Library/Application Support/therss/install.lock" "$HOME/Library/Application Support/therss/kept-install-lock-<startedAt>/" &&
     test ! -e "$HOME/Library/Application Support/therss/install.lock" &&
     echo "完成：已移走锁"
   ```

6. 再次安装时提示 `A previous temporary install remains`，表示还有上次的临时文件。确认没有安装命令在运行，再把提示中的隐藏文件夹 `.TheRSS Dev.installing-<pid>` 移到废纸篓。

### 数据库损坏

还原会丢失备份之后的改动，只在确认数据库损坏时使用。

1. 核对本次备份。结果应为 `ok`：

   ```bash
   sqlite3 -readonly "<备份文件的完整路径>" 'PRAGMA integrity_check;'
   ```

   这条命令可能在备份旁边留下空的 `-wal` 和 `-shm` 文件，第 3 步只复制备份本身。

2. 在数据文件夹中新建一个文件夹，把 `therss.sqlite` 和已有的 `therss.sqlite-wal`、`therss.sqlite-shm`、`therss.sqlite-journal` **一起**移进去保留。只移动其中一部分会损坏还原后的数据库。
3. 把备份 **复制** 为 `therss.sqlite`，保留原来的备份。
4. 对新的 `therss.sqlite` 再运行一次第 1 步的核对，然后打开应用。

## 清理

确认新版本正常、不再需要退回之后，可以把旧的 `TheRSS Dev.backup-*.app` 移到废纸篓。数据库备份含有研究内容和密钥的密文，清理之前请确认不再需要还原。

## 测试包

测试包用来单独试用，不替换已安装的应用：

```bash
npm run package:mac       # 默认包：release/mac-arm64/TheRSS.app
npm run package:test      # 测试包：release/unified-test/mac-arm64/TheRSS Test.app
npm run check:packages    # 核对两种包的身份、版本、图标、字体和许可文件
```

- 测试包使用 `~/Library/Application Support/therss-unified-test/`，从空白开始。它不读取已安装应用的数据，也不写入知识库。
- 安装脚本拒绝测试包。
- 去掉测试包：先退出它，再删除 `release/unified-test` 和上面的数据文件夹，并在“钥匙串访问”中删除 `therss-unified-test Safe Storage`。不要删除名称相近的 `therss Safe Storage`，它属于已安装的应用。

## Apple 开发者资质

本机构建、测试和个人安装不需要付费的 Apple Developer Program。稳定分发给其他用户和启用 macOS 自动更新时，需要 Developer ID、签名和公证。Electron 的 macOS 自动更新要求应用已签名：<https://www.electronjs.org/docs/latest/api/auto-updater/>
