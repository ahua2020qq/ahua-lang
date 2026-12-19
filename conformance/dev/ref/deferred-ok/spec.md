# 文法完整（deferred 显式标记）

```peg
node <- kind ident body
kind <- [a-z]+
ident <- [a-zA-Z_][a-zA-Z0-9_]*
# deferred: body — 实现体留在宿主语言 blob，0.2 定形
```
