// Include the helper extracted from the V8 patch, then exercise shared
// suffixes independently of JavaScript objects and the garbage collector.
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <random>
#include <vector>
#include "split.h"

int main() {
  std::mt19937 rng(1763);
  for (int trial = 0; trial < 100000; ++trial) {
    const int boundary = 1 + rng() % 96;
    const int n = boundary + rng() % 40;
    const int stride = 3;
    const int start = 4;
    std::vector<int> a(start + n * stride, -1);
    std::vector<int> child(n, -1);
    std::vector<int> expected[2];
    auto push = [&](int i, int side) {
      a.at(start + i * stride) = a[side];
      a[side] = i;
    };
    for (int i = 0; i < boundary; ++i) {
      if (rng() % 7 == 0) continue;
      int side = rng() % 2;
      bool live = rng() % 4 != 0;
      if (live) {
        expected[side].push_back(i);
        child[i] = side;
      }
      push(i, 0);
    }
    a[1] = a[0];
    for (int i = boundary; i < n; ++i) {
      int side = rng() % 2;
      expected[side].push_back(i);
      push(i, side);
    }
    auto split = [&] {
      SplitMapChains(0, 1, boundary, start, stride,
                     [&](int p) { return a.at(p); },
                     [&](int p, int v) { a.at(p) = v; },
                     [&](int entry) { return child.at(entry); });
    };
    split();
    for (int side = 0; side < 2; ++side) {
      int p = a[side];
      for (auto i = expected[side].rbegin(); i != expected[side].rend(); ++i) {
        assert(*i == p);
        p = a.at(start + stride * p);
      }
      assert(p == -1);
    }
    auto before = a;
    split();
    assert(before == a);
  }
  std::puts("100000 split cases passed, including repeated splits");
}
