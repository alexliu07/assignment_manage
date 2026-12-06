import { snippetCompletion } from '@codemirror/autocomplete';

const HEADER_COMPLETIONS = [
  '#include <stdio.h>',
  '#include <stdlib.h>',
  '#include <string.h>',
  '#include <math.h>',
  '#include <stdbool.h>',
  '#include <ctype.h>',
  '#include <limits.h>',
  '#include <stdint.h>',
  '#include <float.h>',
  '#include <assert.h>',
  '#include <time.h>',
  '#include <iostream>',
  '#include <vector>',
  '#include <algorithm>',
  '#include <string>'
].map((hdr) => ({
  label: hdr,
  type: 'keyword',
  detail: '头文件',
  boost: 2
}));

const SNIPPET_COMPLETIONS = [
  snippetCompletion(
    '#include <stdio.h>\n\nint main(void) {\n    ${}\n    return 0;\n}\n',
    { label: 'main', detail: 'C 主函数模板', type: 'snippet', boost: 5 }
  ),
  snippetCompletion(
    'for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n    ${}\n}',
    { label: 'fori', detail: 'for (int i = 0; i < n; i++)', type: 'snippet', boost: 4 }
  ),
  snippetCompletion(
    'for (int ${j} = 0; ${j} < ${m}; ${j}++) {\n    ${}\n}',
    { label: 'forj', detail: 'for (int j = 0; j < m; j++)', type: 'snippet', boost: 3 }
  ),
  snippetCompletion(
    'while (scanf("${%d}", &${n}) != EOF) {\n    ${}\n}',
    { label: 'whileeof', detail: '多组输入循环 (EOF)', type: 'snippet', boost: 3 }
  ),
  snippetCompletion(
    'printf("${%d}\\n", ${x});',
    { label: 'printf', detail: 'int printf(const char *fmt, ...)', type: 'function', boost: 4 }
  ),
  snippetCompletion(
    'scanf("${%d}", &${x});',
    { label: 'scanf', detail: 'int scanf(const char *fmt, ...)', type: 'function', boost: 4 }
  ),
  snippetCompletion(
    'fgets(${buf}, sizeof(${buf}), stdin);',
    { label: 'fgets', detail: 'char *fgets(char *s, int size, FILE *stream)', type: 'function', boost: 2 }
  ),
  snippetCompletion(
    'memset(${arr}, ${0}, sizeof(${arr}));',
    { label: 'memset', detail: 'void *memset(void *s, int c, size_t n)', type: 'function', boost: 2 }
  ),
  snippetCompletion(
    'qsort(${arr}, ${n}, sizeof(${arr}[0]), ${cmp});',
    { label: 'qsort', detail: '快速排序 <stdlib.h>', type: 'function', boost: 2 }
  ),
  snippetCompletion(
    'int ${cmp}(const void *a, const void *b) {\n    int x = *(const int *)a;\n    int y = *(const int *)b;\n    return (x > y) - (x < y);\n}',
    { label: 'qsortcmp', detail: 'qsort 比较函数模板', type: 'snippet', boost: 3 }
  ),
  snippetCompletion(
    'typedef struct {\n    ${int x;}\n} ${Node};',
    { label: 'struct', detail: '结构体定义模板', type: 'snippet', boost: 2 }
  ),
  snippetCompletion(
    'malloc((${n}) * sizeof(${int}))',
    { label: 'malloc', detail: '动态内存分配 <stdlib.h>', type: 'function', boost: 2 }
  ),
  snippetCompletion(
    'calloc(${n}, sizeof(${int}))',
    { label: 'calloc', detail: '清零动态内存分配 <stdlib.h>', type: 'function', boost: 1 }
  )
];

const STDLIB_FUNCTIONS = [
  ['putchar', 'int putchar(int c) <stdio.h>'],
  ['getchar', 'int getchar(void) <stdio.h>'],
  ['puts', 'int puts(const char *s) <stdio.h>'],
  ['fputs', 'int fputs(const char *s, FILE *stream) <stdio.h>'],
  ['sprintf', 'int sprintf(char *buf, const char *fmt, ...) <stdio.h>'],
  ['snprintf', 'int snprintf(char *buf, size_t n, const char *fmt, ...) <stdio.h>'],
  ['sscanf', 'int sscanf(const char *str, const char *fmt, ...) <stdio.h>'],
  ['strlen', 'size_t strlen(const char *s) <string.h>'],
  ['strcpy', 'char *strcpy(char *dst, const char *src) <string.h>'],
  ['strncpy', 'char *strncpy(char *dst, const char *src, size_t n) <string.h>'],
  ['strcmp', 'int strcmp(const char *a, const char *b) <string.h>'],
  ['strncmp', 'int strncmp(const char *a, const char *b, size_t n) <string.h>'],
  ['strcat', 'char *strcat(char *dst, const char *src) <string.h>'],
  ['strncat', 'char *strncat(char *dst, const char *src, size_t n) <string.h>'],
  ['strchr', 'char *strchr(const char *s, int c) <string.h>'],
  ['strrchr', 'char *strrchr(const char *s, int c) <string.h>'],
  ['strstr', 'char *strstr(const char *haystack, const char *needle) <string.h>'],
  ['strtok', 'char *strtok(char *str, const char *delim) <string.h>'],
  ['memcpy', 'void *memcpy(void *dst, const void *src, size_t n) <string.h>'],
  ['memmove', 'void *memmove(void *dst, const void *src, size_t n) <string.h>'],
  ['memcmp', 'int memcmp(const void *a, const void *b, size_t n) <string.h>'],
  ['realloc', 'void *realloc(void *ptr, size_t size) <stdlib.h>'],
  ['free', 'void free(void *ptr) <stdlib.h>'],
  ['bsearch', 'void *bsearch(key, base, nmemb, size, cmp) <stdlib.h>'],
  ['atoi', 'int atoi(const char *s) <stdlib.h>'],
  ['atof', 'double atof(const char *s) <stdlib.h>'],
  ['strtol', 'long strtol(const char *s, char **end, int base) <stdlib.h>'],
  ['strtoll', 'long long strtoll(const char *s, char **end, int base) <stdlib.h>'],
  ['strtod', 'double strtod(const char *s, char **end) <stdlib.h>'],
  ['abs', 'int abs(int x) <stdlib.h>'],
  ['labs', 'long labs(long x) <stdlib.h>'],
  ['llabs', 'long long llabs(long long x) <stdlib.h>'],
  ['fabs', 'double fabs(double x) <math.h>'],
  ['sqrt', 'double sqrt(double x) <math.h>'],
  ['pow', 'double pow(double base, double exp) <math.h>'],
  ['sin', 'double sin(double x) <math.h>'],
  ['cos', 'double cos(double x) <math.h>'],
  ['tan', 'double tan(double x) <math.h>'],
  ['log', 'double log(double x) <math.h>'],
  ['log2', 'double log2(double x) <math.h>'],
  ['log10', 'double log10(double x) <math.h>'],
  ['exp', 'double exp(double x) <math.h>'],
  ['floor', 'double floor(double x) <math.h>'],
  ['ceil', 'double ceil(double x) <math.h>'],
  ['round', 'double round(double x) <math.h>'],
  ['fmax', 'double fmax(double a, double b) <math.h>'],
  ['fmin', 'double fmin(double a, double b) <math.h>'],
  ['isalpha', 'int isalpha(int c) <ctype.h>'],
  ['isdigit', 'int isdigit(int c) <ctype.h>'],
  ['isalnum', 'int isalnum(int c) <ctype.h>'],
  ['isspace', 'int isspace(int c) <ctype.h>'],
  ['isupper', 'int isupper(int c) <ctype.h>'],
  ['islower', 'int islower(int c) <ctype.h>'],
  ['tolower', 'int tolower(int c) <ctype.h>'],
  ['toupper', 'int toupper(int c) <ctype.h>'],
  ['assert', 'void assert(expr) <assert.h>'],
  ['exit', 'void exit(int status) <stdlib.h>']
].map(([label, detail]) => ({
  label,
  detail,
  type: 'function',
  apply: `${label}()`
}));

const KEYWORDS_AND_TYPES = [
  ['int', 'type'],
  ['long long', 'type'],
  ['unsigned', 'type'],
  ['unsigned int', 'type'],
  ['unsigned long long', 'type'],
  ['short', 'type'],
  ['char', 'type'],
  ['float', 'type'],
  ['double', 'type'],
  ['void', 'type'],
  ['bool', 'type'],
  ['size_t', 'type'],
  ['int32_t', 'type'],
  ['int64_t', 'type'],
  ['uint32_t', 'type'],
  ['uint64_t', 'type'],
  ['const', 'keyword'],
  ['static', 'keyword'],
  ['extern', 'keyword'],
  ['inline', 'keyword'],
  ['typedef', 'keyword'],
  ['enum', 'keyword'],
  ['union', 'keyword'],
  ['sizeof', 'keyword'],
  ['return', 'keyword'],
  ['if', 'keyword'],
  ['else', 'keyword'],
  ['switch', 'keyword'],
  ['case', 'keyword'],
  ['default', 'keyword'],
  ['for', 'keyword'],
  ['while', 'keyword'],
  ['do', 'keyword'],
  ['break', 'keyword'],
  ['continue', 'keyword'],
  ['true', 'constant'],
  ['false', 'constant'],
  ['NULL', 'constant'],
  ['nullptr', 'constant'],
  ['EOF', 'constant'],
  ['INT_MAX', 'constant'],
  ['INT_MIN', 'constant'],
  ['LLONG_MAX', 'constant'],
  ['LLONG_MIN', 'constant'],
  ['stdin', 'variable'],
  ['stdout', 'variable'],
  ['stderr', 'variable'],
  ['#define', 'keyword'],
  ['#ifdef', 'keyword'],
  ['#ifndef', 'keyword'],
  ['#endif', 'keyword']
].map(([label, type]) => ({ label, type }));

const STATIC_LABELS = new Set([
  ...SNIPPET_COMPLETIONS.map((c) => c.label),
  ...STDLIB_FUNCTIONS.map((c) => c.label),
  ...KEYWORDS_AND_TYPES.map((c) => c.label)
]);

/**
 * Unified CodeMirror 6 CompletionSource for C / C++:
 * combines #include headers, C stdlib functions, code snippets, keywords,
 * and dynamic identifiers defined in the current document.
 */
export function cLanguageCompletionSource(context) {
  // 1. Preprocessor / #include header completion
  const preproc = context.matchBefore(/#[a-zA-Z0-9_<>. /]*/);
  if (preproc && (preproc.from < preproc.to || context.explicit)) {
    return {
      from: preproc.from,
      options: [
        ...HEADER_COMPLETIONS,
        { label: '#define ', type: 'keyword', detail: '宏定义' },
        { label: '#ifdef ', type: 'keyword', detail: '条件编译' },
        { label: '#ifndef ', type: 'keyword', detail: '条件编译' },
        { label: '#endif', type: 'keyword', detail: '条件编译结束' }
      ],
      validFor: /^#[a-zA-Z0-9_<>. /]*$/
    };
  }

  // 2. Standard identifier / keyword / stdlib / snippet completion
  const word = context.matchBefore(/[a-zA-Z_][a-zA-Z0-9_]*/);
  if (!word || (word.from === word.to && !context.explicit)) {
    return null;
  }

  // Collect user-defined identifiers from current document (excluding current cursor token)
  const docText = context.state.doc.toString();
  const seenLocal = new Set();
  const localCompletions = [];
  const tokenRe = /\b([a-zA-Z_][a-zA-Z0-9_]{1,})\b/g;
  let m;
  while ((m = tokenRe.exec(docText)) !== null) {
    const id = m[1];
    if (m.index === word.from && m.index + id.length === word.to) continue;
    if (STATIC_LABELS.has(id) || seenLocal.has(id)) continue;
    seenLocal.add(id);
    localCompletions.push({
      label: id,
      type: 'variable',
      detail: '当前文件',
      boost: 1
    });
    if (localCompletions.length >= 120) break;
  }

  return {
    from: word.from,
    options: [
      ...SNIPPET_COMPLETIONS,
      ...STDLIB_FUNCTIONS,
      ...KEYWORDS_AND_TYPES,
      ...localCompletions
    ],
    validFor: /^[a-zA-Z_][a-zA-Z0-9_]*$/
  };
}
