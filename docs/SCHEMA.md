# 数据结构

当前只有一家门店，但业务表都带 `store_id`，界面不出现选店。表结构见 `migrations/001_init.sql`。

## stores
门店。第一期固定 `id = 1`。

## banners
首页轮播图：图片、标题、排序、是否启用。

## service_categories
服务分类。

## services / service_images
服务项目：价格（分）、时长（分钟）、封面、是否热门；作品图单独存放。

## technicians
美甲师资料。预约必须指定一位启用中的美甲师。

## business_settings
时段长度 `slot_minutes`、每个时段全店可接待人数 `capacity_per_slot`。

## business_hours
按星期的营业开始/结束时间，以及是否休息。

## holidays
节假日休息日期。

## users / favorite_technicians
顾客。无 AppID 时用模拟 `openid`。常用美甲师单独关联。

## appointments
预约：门店、顾客、美甲师、服务、日期、开始/结束时间、价格快照。

状态：
- `pending` 待确认
- `confirmed` 已确认
- `completed` 到店完成
- `no_show` 爽约
- `cancelled` 已取消

占用时段的状态只有 `pending` 和 `confirmed`。

## admin_users / sessions
管理员账号只存密码哈希。登录会话用随机 token。
