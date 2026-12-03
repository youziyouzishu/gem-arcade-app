# 宝石游乐场

第 5 套「现代卡牌」试玩版。玩家 App 使用 React Native、Expo 和 TypeScript。运营后台使用 Vue 3 和 Vite。两个页面连接同一个 Node.js 服务和 SQLite 数据库。

## 试玩内容

- 大逃生、神尊护体和点石成金由服务端每 60 秒开奖。各模式有独立轮次，所有加入同一轮的玩家看到同一个结果。无人选中胜方时退回这一轮的投入。点石成金展示最近 100 局的普通模式统计和困难模式最近 10 局赢家。
- 宝石盲盒即时开奖。从 30 个盒子选择 15 个，命中唯一中奖盒时返还两倍投入。
- 闪卡页有 168 元示例价格、模拟订单与饕餮产出。个人页可体验测试身份验证、邀请与果树、八档矿机、工会与卡商、赠送试算及宝石流水。试玩宝石与闪卡模拟宝石独立记账。
- 后台提供对局及游戏开停、测试账号、模拟订单及退款、流水、矿机邀请、公会卡商和操作记录。

## 启动 App 和后台

使用 Node.js 22.18+、24.3+ 或 26。

```sh
npm ci
EXPO_PUBLIC_API_URL=/ npm run build:web
export GEM_ADMIN_KEY="$(node -p "require('node:crypto').randomBytes(24).toString('hex')")"
printf '%s\n' "$GEM_ADMIN_KEY"
npm run server
```

在 [试玩 App](http://localhost:8772/) 和 [管理后台](http://localhost:8772/admin/) 打开两个入口。后台用终端生成的密钥登录。服务监听本机，数据库默认使用 `server/data/arcade.sqlite`。如需使用其他端口或 SQLite 文件，可设置 `GEM_PORT` 或 `GEM_DB_PATH`。

测试账号可填写姓名「测试玩家」、号码 `TEST-001`、证件编号 `TEST-ID-001` 和验证码 `123456`。独立的试玩会话可通过不同浏览器会话建立。界面从服务端读取实际测试订单和余额。StoreKit 内购与 Android 支付渠道待接入，当前订单和身份校验均为测试流程。

`npm start` 启动 Expo，可体验单机玩法。单机试玩进度存于当前设备。

## 检查

```sh
npm run typecheck
node --test server/business.test.mjs
npm run build:admin
```
