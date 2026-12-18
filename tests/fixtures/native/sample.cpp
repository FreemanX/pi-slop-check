namespace ns {
class Widget {
 public:
  int area(int w, int h) const {
    if (w <= 0 || h <= 0) {
      return 0;
    }
    return w * h;
  }
};
}  // namespace ns

int apply(int v) {
  auto f = [](int x) { return x ? x : 1; };
  try {
    return f(v);
  } catch (...) {
    return -1;
  }
}
