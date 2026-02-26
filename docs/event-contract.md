# 统一事件协议（RawEvent）

```json
{
  "eventId": "string",
  "sourceApp": "cursor|chatgpt-web|claude-web|gemini-web",
  "sourceConversationId": "string",
  "role": "user|assistant|system",
  "content": "string",
  "timestamp": "ISO-8601",
  "url": "string",
  "metadata": {}
}
```

## 字段说明

- `eventId`: 事件唯一 ID，建议 `timestamp + random` 组合
- `sourceApp`: 来源平台
- `sourceConversationId`: 原始会话 ID
- `role`: 说话角色
- `content`: 当前消息文本
- `timestamp`: 事件时间
- `url`: 来源 URL（若可用）
- `metadata`: 扩展字段（例如 tabId、workspaceId、模型名）

## Cursor 采集建议

- 优先通过 Cursor 扩展 API 获取聊天消息变化事件
- 若 API 不完整，可通过“用户主动发送问题时”事件 + 当前面板内容快照补齐
- 与网页采集同样写入 `/events`，保持统一协议

