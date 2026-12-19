// peg 夹具：完整文法
program
  = item _ EOF
item        = "a" ident
ident       = [a-z]+
_           = ws*
ws          = [ \t]
EOF         = !.
