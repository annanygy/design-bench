# 私有实验登记

每次执行都复制一份 run.example.json 到作品目录之外。下列信息由参与者自报，工具只检查格式。请移除个人数据、访问密钥、签名链接和本机绝对路径。不要将完成的登记表或 private.json 提交到公开仓库。

- 两组共用 pair_id，使用英文字母、数字、下划线和连字符。同一批的两组使用相同的正整数 repeat，下一次独立重复递增。
- model 填实际名称和版本或快照标识，client 填客户端和版本。无法确认版本时明确填“未知”，在 deviations 说明，不据此做严格版本比较。
- 无技能组保持 skill 为 null。技能组使用下面的对象，替换名称、来源、版本和 64 位十六进制校验值。使用公开上游网址或可核查的来源说明。sha256 取实际使用的 SKILL.md 原始文件字节的 SHA-256，可用 `python3 -c "import hashlib,pathlib,sys; print(hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest())" SKILL.md` 计算。引用附加资产时另记仓库提交号和改动。
- budget 填事先规定的时间、生成次数、费用和同等重试上限，duration_minutes 填实际分钟数，可用小数。image_model 填生图模型和版本，不生图填 null。image_count 填尝试总次数，含重试和失败。prompts 按顺序存放生图提示词文本，每次尝试一条。
- asset_sources 列出自制、生成和第三方素材说明、来源与授权。许可证文件留在作品中。deviations 填上下文、自动挂载技能、人工干预、额外费用或预算偏差等，可以为空。

```json
{
  "name": "技能名称",
  "source": "上游来源与提交号",
  "version": "版本号",
  "sha256": "替换为实际校验值"
}
```
