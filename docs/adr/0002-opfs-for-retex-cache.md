# retex のキャッシュの永続化には OPFS を使う

retex の TeX ツリーとフォーマット（RETEX_CACHE）は訪問をまたいで使い回す必要があり、ABI はファイルの更新時刻が保たれることを要求する。永続化先には OPFS（Origin Private File System）を選び、初版はキャッシュ配下の丸ごと同期とする。IndexedDB はファイルと更新時刻の意味論を自前で再現することになり、取り違えの余地が大きい。
