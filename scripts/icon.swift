// Run from the repo root on macOS to draw the app icon: the n and the cursor of the word
// nackly, as on the connect page (worker/pages.ts). The drawing is 100 units wide.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let ctx = CGContext(data:nil,width:1024,height:1024,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
func color(_ hex:Int) -> CGColor { CGColor(srgbRed:Double(hex>>16)/255,green:Double(hex>>8&255)/255,blue:Double(hex&255)/255,alpha:1) }
func at(_ x:Double,_ y:Double) -> CGPoint { CGPoint(x:x,y:y) }
ctx.translateBy(x:0,y:1024)
ctx.scaleBy(x:10.24,y:-10.24)
ctx.setFillColor(color(0x13567a))
ctx.fill(CGRect(x:0,y:0,width:100,height:100))
ctx.setFillColor(color(0xffffff))
ctx.move(to:at(21,33))
ctx.addQuadCurve(to:at(26,28),control:at(21,28))
ctx.addLine(to:at(27,28))
ctx.addQuadCurve(to:at(32.4,32.2),control:at(31.5,28))
ctx.addCurve(to:at(44,27),control1:at(35.4,28.9),control2:at(39.4,27))
ctx.addCurve(to:at(61,45),control1:at(54.5,27),control2:at(61,34))
ctx.addLine(to:at(61,67))
ctx.addQuadCurve(to:at(55,73),control:at(61,73))
ctx.addQuadCurve(to:at(49,67),control:at(49,73))
ctx.addLine(to:at(49,47))
ctx.addCurve(to:at(41.3,38),control1:at(49,41.2),control2:at(46,38))
ctx.addCurve(to:at(33,47),control1:at(36.4,38),control2:at(33,41.6))
ctx.addLine(to:at(33,67))
ctx.addQuadCurve(to:at(27,73),control:at(33,73))
ctx.addQuadCurve(to:at(21,67),control:at(21,73))
ctx.closePath()
ctx.fillPath()
ctx.setFillColor(color(0xffd081))
ctx.addPath(CGPath(roundedRect:CGRect(x:72,y:17,width:7,height:62),cornerWidth:2.5,cornerHeight:2.5,transform:nil))
ctx.fillPath()
let url=URL(fileURLWithPath:"mobile/icon.png")
let dest=CGImageDestinationCreateWithURL(url as CFURL,UTType.png.identifier as CFString,1,nil)!
CGImageDestinationAddImage(dest,ctx.makeImage()!,nil)
precondition(CGImageDestinationFinalize(dest))
