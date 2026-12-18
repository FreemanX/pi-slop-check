#include <stdio.h>

/* block comment
   spanning lines */
int classify(int kind, int a, int b) {
    int x = 0;
    if (kind == 1) {
        x = 1;
    } else if (kind == 2) {
        x = 2;
    }
    switch (a) {
        case 1: x += 1; break;
        case 2: x += 2; break;
        default: x = 0;
    }
    for (int i = 0; i < b && i < 10; i++) {
        x += i;
    }
    while (x > 100) x--;
    return x > 0 ? x : -x;
}
