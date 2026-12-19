# blobs/ — 内容寻址实现制品

`blobs/<sha256>`；默认单 blob 上限 10 MiB（超出需 Warden 批准）；许可白名单在 policy schema 以 SPDX 表达式声明。实现制品由 runner 校验 hash 后使用。
