// Run from the repo root on macOS to regenerate the original sunrise mark.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let ctx = CGContext(data:nil,width:1024,height:1024,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
let gradient = CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:[CGColor(red:0.045,green:0.18,blue:0.15,alpha:1),CGColor(red:0.105,green:0.37,blue:0.30,alpha:1)] as CFArray,locations:[0,1])!
ctx.drawLinearGradient(gradient,start:.zero,end:CGPoint(x:0,y:1024),options:[])
let gold=CGColor(red:1,green:0.75,blue:0.37,alpha:1)
let mint=CGColor(red:0.55,green:0.91,blue:0.75,alpha:1)
ctx.setLineCap(.round)
ctx.setStrokeColor(gold)
ctx.setLineWidth(51)
for i in 0...6 {
 let angle=Double(i) * Double.pi/6
 ctx.move(to:CGPoint(x:512+277*cos(angle),y:451+277*sin(angle)))
 ctx.addLine(to:CGPoint(x:512+341*cos(angle),y:451+341*sin(angle)))
 ctx.strokePath()
}
ctx.setFillColor(gold)
ctx.addArc(center:CGPoint(x:512,y:451),radius:204,startAngle:0,endAngle:.pi,clockwise:false)
ctx.fillPath()
ctx.setStrokeColor(mint)
ctx.setLineWidth(67)
for (y,w) in [(355,322),(226,185)] {
 ctx.move(to:CGPoint(x:512-w,y:y))
 ctx.addLine(to:CGPoint(x:512+w,y:y))
 ctx.strokePath()
}
let url=URL(fileURLWithPath:"mobile/icon.png")
let dest=CGImageDestinationCreateWithURL(url as CFURL,UTType.png.identifier as CFString,1,nil)!
CGImageDestinationAddImage(dest,ctx.makeImage()!,nil)
precondition(CGImageDestinationFinalize(dest))
