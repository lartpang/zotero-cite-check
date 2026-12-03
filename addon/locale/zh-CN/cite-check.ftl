cite-check-menu-new-project =
    .label = 建立核查项目…
cite-check-not-ready = 这一步还没有实现。

cite-check-pref-analyzer-title = 核查用的 agent
cite-check-pref-agent = Agent
cite-check-pref-agent-custom =
    .label = 自定义命令
cite-check-pref-agent-model = 模型（按该 agent 的写法；留空：Claude Code 用 Sonnet，其他用各自默认）
cite-check-pref-agent-command = 自定义命令模板（选“自定义命令”时用；可用 {"{"}dir{"}"}、{"{"}prompt{"}"}、{"{"}model{"}"}）
cite-check-pref-agent-help = “开始核查”复制的命令按这里生成。每次导出都会在项目文件夹里写好 AGENTS.md，以及 Claude Code、Codex、Gemini CLI、Copilot CLI、VS Code、Cursor 的项目级 MCP 配置：这些 agent 打开项目文件夹就能用 cite-check 工具（首次可能要你确认或信任该文件夹）。其他能读 AGENTS.md 的 agent 用文件和 cite-check.mjs 也能完成核查。
cite-check-pref-projects-dir = 项目文件目录（留空：Zotero 数据目录下的 “cite-check”）
cite-check-pref-citing-text =
    .label = 向 agent 提供被核查论文的全文
cite-check-pref-citing-text-help = 项目文件夹里保存被引 PDF 的全文；打开这一项时也保存被核查论文本身的全文，agent 可以读到引用前后更多的内容。agent 读到的内容会发给它所用的模型服务。核查未公开的稿件时可以关掉，agent 就只能看到含引用的句子和上下文。下次导出时生效。
cite-check-pref-fulltext-title = 获取全文
cite-check-pref-fulltext-auto =
    .label = 装了 Fulltext Plus 就用它（并行检索、更多来源、手动下载队列），否则用 Zotero 自带的查找
cite-check-pref-fulltext-zotero =
    .label = 总是用 Zotero 自带的“查找可用 PDF”
cite-check-pref-fulltext-found = 已检测到 Fulltext Plus { $version }。
cite-check-pref-fulltext-missing = 未检测到 Fulltext Plus（需要 0.2.0 及以上并已启用），将使用 Zotero 自带的查找。
cite-check-pref-ocr-title = 扫描版 PDF（MinerU OCR）
cite-check-pref-use-mineru =
    .label = 扫描版 PDF 使用 MinerU 在本机识别出的文字
cite-check-pref-mineru-command = MinerU 命令（留空：自动查找名为 mineru 的 conda 环境）
cite-check-pref-mineru-home = MinerU 主目录（留空：~/.mineru）
cite-check-pref-mineru-status = 命令：{ $command } · 官方 skill：{ $skill } · 读取 MinerU { $versions } 的结果 · 主目录：{ $home }。插件本身不运行 MinerU、不上传文件：由 agent 按官方 skill 在本机运行，插件按 PDF 的 SHA-256 读取结果。
cite-check-pref-import-title = 导入参考文献
cite-check-pref-from-reference =
    .label = 都查不到时，用参考文献原文建条目
cite-check-pref-from-reference-help = Crossref 和 OpenAlex 都查不到的参考文献（例如论文集前言），直接从原文取出标题、作者、出处和年份建条目，并打上“待核对”标签。因网络问题没查成的不会这样处理。
cite-check-pref-openalex-title = OpenAlex
cite-check-pref-openalex-key = API 密钥（可选）
cite-check-pref-openalex-help = 用于检索 Crossref 查不到的参考文献。不填时，同一网络下的所有人共用一份很小的每日免费额度；在 openalex.org/settings/api 免费申请的密钥有自己的额度。密钥保存在 Zotero 设置里，只会发送给 api.openalex.org。

## 建立项目

cite-check-prompt-collection = 参考文献放入的分类（用 “/” 表示子分类）：
cite-check-progress-create = 建立核查项目
cite-check-progress-reading = 正在读取论文文字…
cite-check-progress-resolving = 正在处理参考文献：{ $done } / { $total }
cite-check-progress-created = 完成：已在库中 { $existing } 条，新导入 { $imported } 条，未识别 { $unresolved } 条。
cite-check-progress-fulltext = 获取全文
cite-check-progress-fulltext-done = 全文（{ $finder ->
    [fulltext-plus] Fulltext Plus
   *[other] Zotero
} 查找）：{ $found } 条可用，{ $missing } 条缺 PDF（“缺全文”）{ $needsManual ->
    [0] {""}
   *[other] ，其中 { $needsManual } 条需要手动下载（见 Fulltext Plus 的手动下载队列）
}{ $unreadable ->
    [0] {""}
   *[other] ，{ $unreadable } 条读不出文字（“全文不可读”）
}{ $mismatch ->
    [0] {""}
   *[other] ，{ $mismatch } 条 PDF 可能不是这篇（“全文待核对”）
}。

cite-check-error-no-pdf = 请选中一篇带 PDF 的论文。
cite-check-error-collection-path = 分类路径为空。
cite-check-error-scanned = 这个 PDF 没有文字层（可能是扫描版）。已把 MinerU 识别命令复制到剪贴板：在终端运行它（只在本机识别），完成后重新建立项目。
cite-check-error-no-bibliography = 没有在这个 PDF 里找到参考文献表。
cite-check-error-sdt = Zotero 无法读取这个 PDF 的文字（{ $reason }）。
cite-check-error-generic = 出错了：{ $reason }

## 条目面板

cite-check-section-header =
    .label = 引用核查
cite-check-section-sidenav =
    .tooltiptext = 引用核查
cite-check-section-loading = 加载中…
cite-check-button-fulltext = 获取全文
cite-check-section-unresolved = 有 { $count } 条参考文献没有检索到或没能创建：
cite-check-button-show-unresolved = 查看未识别…
cite-check-button-import-window = 导入结果…
cite-check-progress-parsed = 找到 { $total } 条参考文献，正在导入窗口中逐条检索。
cite-check-error-identifier = 请输入 DOI（10.…）、doi.org 链接或 arXiv 编号。
cite-check-error-row-busy = 这条参考文献还在处理中。
cite-check-error-url = 请输入以 http:// 或 https:// 开头的网址。
cite-check-progress-reading-pdfs = 正在读取 PDF 文字：{ $done } / { $total }
cite-check-progress-export = 导出核查清单
cite-check-progress-export-done = 找到 { $places } 处引用（{ $citations } 条，覆盖 { $cited } / { $references } 条参考文献）；其中 { $notCheckable } 条因缺全文无法核查。文件在项目文件夹里。
cite-check-step-references = 参考文献
cite-check-step-references-detail = { $total } 条（{ $style }）· 在库 { $existing } · 新导入 { $new } · 未识别 { $unresolved }
cite-check-step-fulltext = 全文
cite-check-step-fulltext-detail = { $found } / { $total } 条可用{ $unreadable ->
    [0] {""}
   *[other] {" · "}{ $unreadable } 条读不出文字
}{ $mismatch ->
    [0] {""}
   *[other] {" · "}{ $mismatch } 条 PDF 可能不是这篇（已打上“全文待核对”标签）
}
cite-check-step-citations = 引用
cite-check-step-citations-detail = { $places } 处 · { $citations } 条 · 覆盖 { $cited } / { $references } · 无法核查 { $notCheckable }{ $uncited ->
    [0] {""}
   *[other] {" · "}正文未引用 { $uncited }
}
cite-check-step-citations-none = 获取全文后自动定位
cite-check-status-tip-existing =
    .title = 已在库中
cite-check-status-tip-new =
    .title = 新导入
cite-check-status-tip-unresolved =
    .title = 未识别
cite-check-status-tip-cancelled =
    .title = 已取消
cite-check-section-button-reparse =
    .tooltiptext = 重新解析…
cite-check-section-button-folder =
    .tooltiptext = 显示项目文件
cite-check-step-check = 核查
cite-check-step-check-detail = 已核查 { $done } / { $total } · 支持 { $supported } · 部分支持 { $partly } · 不支持 { $unsupported } · 未找到证据 { $noEvidence } · 无法核查 { $notCheckable }{ $wrongReference ->
    [0] {""}
   *[other] {" · "}疑似引错文献 { $wrongReference }
}{ $human ->
    [0] {""}
   *[other] {" · "}人工复核 { $human } 条，与模型一致 { $agree } 条
}
cite-check-step-check-none = { $total ->
    [0] 获取全文后即可开始核查
   *[other] { $total } 条引用待核查：点“开始核查”，在终端里粘贴运行
}
cite-check-button-claude = 开始核查（复制 { $agent } 命令）
cite-check-progress-command = 已复制命令
cite-check-progress-command-copied = 项目已重新导出，{ $agent } 的启动命令已复制。在终端里粘贴运行，它会按项目文件夹里的 AGENTS.md 核查引用；完成后回到这里写回批注。agent 读到的内容（引用句、被引全文，以及设置允许时的论文全文）会发给它所用的模型服务。
cite-check-step-annotate = 批注
cite-check-step-annotate-detail = 论文里 { $citing } 处引用高亮，被引文献里 { $evidence } 段证据高亮，已生成批注笔记
cite-check-step-annotate-none = 尚未写回
cite-check-button-annotate = 写回批注
cite-check-button-annotate-again = 重新写回
cite-check-button-note = 打开批注笔记
cite-check-progress-annotate = 写回批注
cite-check-progress-annotate-places = 正在写回：{ $done } / { $total } 处引用
cite-check-progress-annotate-done = 已写回 { $citing } 处引用高亮、{ $evidence } 段证据高亮和批注笔记{ $missing ->
    [0] 。
   *[other] ；{ $missing } 段证据在 PDF 里定位不到，未高亮。
}
cite-check-menu-open = Cite Check：打开被引原文
cite-check-menu-judge = Cite Check：人工改判…
cite-check-judge-which = 这处引用了多篇文献，改判哪一条？
cite-check-judge-current = { $verdict }（当前）
cite-check-judge-reset = 撤销人工判定（恢复模型判定：{ $verdict }）
cite-check-judge-prompt = [{ $ref }] 模型判定：{ $verdict }
    { $claim }
    选择你的判定：
cite-check-judge-note = 人工备注（可留空）：
cite-check-step-annotate-stale = 核查结果有更新，批注还是旧的：请重新写回
cite-check-button-clear = 清除批注
cite-check-confirm-clear = 删除本项目在论文和被引文献 PDF 里创建的全部高亮，以及批注笔记？你自己的批注不受影响。
cite-check-confirm-delete = 删除这个核查项目？会删除本项目创建的高亮、批注笔记和项目文件夹（核查结果、人工改判都会丢失）。分类和导入的参考文献条目保留。
cite-check-section-button-delete =
    .tooltiptext = 删除核查项目…
cite-check-pref-mcp-title = Zotero MCP 服务（让 agent 驱动 Cite Check）
cite-check-pref-mcp-enabled =
    .label = 开启 MCP 服务
cite-check-pref-mcp-write =
    .label = 允许 agent 写入 Zotero（建项目、导入条目、附加 PDF、写批注）
cite-check-pref-mcp-help = 地址只在本机可用。agent 通过 stdio 桥接连接，桥接用令牌为每个请求签名。桥接从 Zotero 数据目录里的令牌文件读取令牌：复制的配置里只有这个文件的路径，令牌本身也不会在请求中传输。关闭写入时，agent 只能访问你开放给它们的项目（在各项目的“引用核查”区块里开关，下方列出），只能读取和提交核查结果，也不能检索你的文库；打开写入后，agent 可以访问所有核查项目、检索文库、建项目和条目、附加 PDF、写回批注。人工改判始终只能由你在 Zotero 里做。
cite-check-pref-mcp-bearer =
    .label = 同时接受通过普通 HTTP 直接携带令牌（供不支持 stdio 的 agent；令牌和论文文字会出现在 Zotero 的调试日志里）
cite-check-pref-mcp-http-off = 先在上面打开普通 HTTP，才能复制这份配置
cite-check-pref-mcp-bridge-failed = stdio 桥接没能安装，所以没有复制任何配置：{ $error }。请排除原因（例如项目文件目录）后再点一次。
cite-check-pref-mcp-projects =
    .value = 向 agent 开放的项目（关闭写入时，agent 只能访问这些项目）：
cite-check-pref-mcp-projects-none = 暂无。可以在项目的“引用核查”区块里开放。
cite-check-pref-mcp-revoke = 关闭
cite-check-step-check-mcp = 允许 Zotero MCP 服务上的 agent 使用本项目（读取、提交结果）。对所有配置了令牌的 agent 都有效。
cite-check-step-check-mcp-all = 设置里已允许写入 Zotero，Zotero MCP 服务上的 agent 可以使用所有项目。
cite-check-pref-mcp-copy-claude =
    .label = 复制 Claude Code 命令
cite-check-pref-mcp-copy-json =
    .label = 复制 MCP 配置（HTTP）
cite-check-pref-mcp-copy-stdio =
    .label = 复制 MCP 配置（stdio 转发）
cite-check-pref-mcp-renew =
    .label = 重新生成令牌…
cite-check-pref-mcp-copied = 已复制到剪贴板
cite-check-pref-mcp-renewed = 已生成新令牌。用桥接配置的 agent 不受影响；普通 HTTP 配置需要重新复制。
cite-check-confirm-renew-token = 生成新令牌？用桥接配置的 agent 会从令牌文件读到新令牌，不受影响；普通 HTTP 配置需要重新复制。
cite-check-error-agent-busy = agent 正在处理这个项目，请等它完成后再操作。
cite-check-agent-running = agent 正在处理这个项目：{ $kind ->
    [import] 检索并导入参考文献
    [fulltext] 获取全文并定位引用
   *[other] { $kind }
}{ $total ->
    [0] {""}
   *[other] （{ $done } / { $total }）
}。完成前请不要操作这个项目。
cite-check-verdict-supported = 支持
cite-check-verdict-partly = 部分支持
cite-check-verdict-unsupported = 不支持
cite-check-verdict-no-evidence = 未找到证据
cite-check-verdict-not-checkable = 无法核查（缺全文）
cite-check-verdict-unknown = 未知判定
cite-check-pref-result-language = 核查结果与批注的语言
cite-check-pref-result-language-auto =
    .label = 跟随 Zotero 界面语言
cite-check-pref-result-language-help = 写回的批注、批注笔记，以及要求 agent 撰写的论断和理由都用这种语言；改了之后对新核查和重新写回生效。已有结果里 agent 写的文字不会被翻译。
cite-check-evidence-title = 《{ $title }》中有 { $count } 处引用用到这段原文
cite-check-evidence-place = 第 { $page } 页 [{ $ref }] · { $verdict }
cite-check-evidence-place-human = 第 { $page } 页 [{ $ref }] · { $verdict }（人工；模型：{ $model }）
cite-check-evidence-not-checked = 未核查
cite-check-evidence-claim = 论断：
cite-check-evidence-reason = 理由：
cite-check-evidence-note = 人工备注：
cite-check-evidence-open = 在论文中查看
cite-check-migrated-evidence = Cite Check 已从旧版本写入被引 PDF 的 { $count } 条证据高亮中删去论文的文字（标题、引用句、分析）。此前带批注导出或分享过的 PDF 里可能仍有这些内容。
cite-check-withdraw-failed = 有 { $count } 个项目文件夹里的论文全文没能删除或没法检查（见下；暂时不在的文件夹，例如未连接的磁盘，每次启动都会再试）。请手动删除其中的 text/citing.json，或删除这些文件夹。
    
    { $folders }
cite-check-pref-mcp-token-failed = 令牌文件不是仅你可读，所以没有复制任何配置：{ $error }
