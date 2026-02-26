# Cursor 插件使用说明

该目录是一个可加载到 Cursor（兼容 VS Code 扩展）的最小插件。

## 功能

- 提供命令：`Thought Path: Open Visualizer`
- 打开侧边 Webview 面板，实时显示思考路径节点图
- 数据来源：`http://localhost:4010/graph`

## 使用

1. 先启动后端服务：

```bash
node backend/ingest-server.js
```

2. 启动 Cursor 聊天桥接器（自动采集 Cursor 对话）：

```bash
node backend/cursor-transcript-bridge.js ~/.cursor
```

3. 在 Cursor 的扩展开发模式加载 `cursor-extension/`
4. 命令面板运行：`Thought Path: Open Visualizer`

## 说明

当前版本已支持“从本机 Cursor 转录自动采集 + IDE 面板可视化”。  
如果 Cursor 未来调整转录数据结构，需要同步微调桥接器解析逻辑。

