use std::io::{BufRead,BufReader,Write};
use std::process::{Command,Stdio};
use std::time::Duration;

#[test]
fn independent_slots_continue_between_control_requests() {
    let mut child=Command::new(env!("CARGO_BIN_EXE_castlink-media-core"))
        .arg("--synthetic-control").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut input=child.stdin.take().unwrap();
    let mut output=BufReader::new(child.stdout.take().unwrap());
    let mut command=|request:&str| {
        writeln!(input,"{}",request).unwrap();
        input.flush().unwrap();
        let mut line=String::new();
        output.read_line(&mut line).unwrap();
        line
    };
    assert!(command("HELLO 1").contains("\"protocol\":1"));
    assert!(command("START a 60").contains("\"ok\":true"));
    assert!(command("START b 30").contains("\"ok\":true"));
    assert!(command("START a 60").contains("exists"));
    assert!(command("START c 25").contains("fps"));
    assert!(command(&"x".repeat(4096)).contains("line"));
    std::thread::sleep(Duration::from_millis(300));
    assert!(command("STOP a").contains("\"ok\":true"));
    let status=command("STATUS b");
    let ticks=status.split("\"ticks\":").nth(1).unwrap().trim().trim_end_matches('}').parse::<u64>().unwrap();
    assert!(ticks>0);
    assert!(command("STATUS a").contains("missing"));
    assert!(command("QUIT").contains("\"ok\":true"));
    assert!(child.wait().unwrap().success());
}
