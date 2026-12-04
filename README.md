# 问隅 · AI 对话

问隅是一个流式、多轮 AI 对话页。支持快捷提示词、停止生成、失败重试、复制回复及本地会话历史。运行需要 Node.js 24 或 Docker，项目直接使用 Node.js 标准库。

## Awesome Deploy 一键部署

部署名称 `wenyu` 已确认，对应 `awesome.yaml` 的 `app.subdomain`。应用显示名称为「问隅」。名称占用及保留名由目标平台在预检时确认。

1. 在 OWS Community 的一键部署入口选择「上传压缩包」，上传 `wenyu-awesome-deploy.zip` 并进行预检。
2. 按向导填写供应商签发的 `MODEL_API_KEY` 和你设定的 `CHAT_ACCESS_CODE`。访问口令建议使用足够长的随机可打印 ASCII 字符串，长度不超过 256 字符，无空格。
3. 核对项目名称 `wenyu` 后提交。目标环境需要允许容器通过 HTTPS 访问模型服务。
4. 打开发布后的页面，点击「连接设置」，输入 `CHAT_ACCESS_CODE`，连接后即可发送消息。

| 运行配置 | 默认值或来源 | 用途 |
| --- | --- | --- |
| `MODEL_BASE_URL` | `https://api.openai.com/v1` | 与 Chat Completions 兼容的基础地址。可在上传前修改 `awesome.yaml`。由服务端追加 `/chat/completions`。 |
| `MODEL_NAME` | `gpt-4.1-mini` | 供应商提供的模型 ID。切换供应商时一起修改。 |
| `MODEL_API_KEY` | 平台运行密钥 | 供应商 API Key，由服务端发送给模型 API。 |
| `CHAT_ACCESS_CODE` | 平台运行密钥 | 允许使用网页调用模型的共享口令。 |
| `PORT` | `8080` | 监听端口，与清单一致。 |

自定义供应商需支持 OpenAI 兼容的 Chat Completions、Bearer 鉴权和 SSE 流式文本。使用 `MODEL_BASE_URL` 与 `MODEL_NAME` 选择供应商和模型。项目仅在配置本机测试服务时接受回环 HTTP 地址。

模型 API 密钥由运行环境注入，网页只接收当前访问者输入的访问口令，并在页面内存中保留到刷新或断开连接。最多保存 30 段本地会话，每段保留最近 40 轮。发送请求时会在长度限制内带上当前会话最近的完整轮次。用户消息可输入 4,000 字符，服务端模型请求超时时间为 90 秒。会话记录存于浏览器站点数据中，随消息发送给配置的模型服务。

## 本地运行

在解压目录中打开终端，以下命令使用 Bash 隐藏输入。填入模型供应商签发的 Key，并设定网页登录的访问口令。

```bash
bash
read -rsp '模型 API Key: ' MODEL_API_KEY; printf '\n'
read -rsp '网页访问口令: ' CHAT_ACCESS_CODE; printf '\n'
export MODEL_API_KEY CHAT_ACCESS_CODE
node server.mjs
```

用浏览器打开 [http://localhost:8080](http://localhost:8080)。如需更换兼容模型，在启动前设置 `MODEL_BASE_URL` 和 `MODEL_NAME`。

`GET /healthz` 检查服务进程及本地模型配置。未配置时返回 HTTP 503，网页仍可打开并显示配置提示。口令验证只检查网页登录权限。模型连通性和凭证有效性由实际发送消息验收。

## 交付验证

已通过 Awesome Deploy v2 官方 Schema 校验，并核对清单路径、入口、端口、健康检查、离线构建条件与运行密钥引用。Dockerfile 使用一份基础镜像，构建过程中直接复制源码和静态文件，运行身份为 `65532:65532`。

本地 HTTP 集成测试和 Chrome 桌面界面使用同一个真实应用，模型上游由本地 SSE 测试服务提供。验证了口令校验、流式输出、多轮上下文、错误恢复、长文本滚动和历史记录。容器构建、目标平台线上预检与发布、第三方模型真实凭证调用留待目标环境验证。
