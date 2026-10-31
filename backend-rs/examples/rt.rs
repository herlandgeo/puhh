fn main() {
    let a: Vec<String> = std::env::args().collect();
    let book = umya_spreadsheet::reader::xlsx::read(std::path::Path::new(&a[1])).unwrap();
    for n in book.get_defined_names() { println!("wb: {} {}", n.get_name(), n.get_address()); }
    let ws = book.get_sheet_by_name(&a[2]).unwrap();
    for n in ws.get_defined_names() { println!("ws: {} {}", n.get_name(), n.get_address()); }
    for im in ws.get_image_collection() {
        println!("img {:?} {:?}", im.get_one_cell_anchor().is_some(), im.get_two_cell_anchor().is_some());
        if let Some(o) = im.get_one_cell_anchor() { println!("  ext {} {}", o.get_extent().get_cx(), o.get_extent().get_cy()); }
    }
}
