// line comment
pub struct Counter { n: i32 }

impl Counter {
    pub fn step(&mut self, k: i32) -> i32 {
        match k {
            0 => 0,
            1 | 2 => 1,
            _ => {
                if k > 10 && self.n > 0 { 2 } else { 3 }
            }
        }
    }
}

fn total(xs: &[i32]) -> i32 {
    let mut s = 0;
    for x in xs {
        if *x < 0 { continue; }
        s += x;
    }
    s
}
