int sum_pos(int *v, int n) {
    int s = 0;
    for (int i = 0; i < n; i++) {
        if (v[i] > 0) s += v[i];
    }
    return s;
}

int sum_big(int *w, int m) {
    int t = 0;
    for (int j = 0; j < m; j++) {
        if (w[j] > 0) t += w[j];
    }
    return t;
}
