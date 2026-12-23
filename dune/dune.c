// Draws the Dusk theme's sand. The skyline of each dune passes through the points it is given (CSS pixels),
// so the ridge is the chart. Built to WebAssembly by build.sh; runs in public/dune.js, off the main thread.
#define NX 580
#define NZ 850
#define MAXPX (2200*2000)
#define E(n) __attribute__((export_name(#n)))
static float H[NZ][NX],N1[NZ][NX],N2[NZ][NX]; static int haveN; static const float X0=-1.18f,X1=.66f,Z0=.55f,Z1=3.6f;
static unsigned char out[MAXPX*4]; static int TOP[4000]; static float EC[4000][4]; static float P_[512], KX[64],KY[64]; static int KN,PKI;
E(pixels) unsigned char*pixels(void){return out;} E(params) float*params(void){return P_;} E(maxpx) int maxpx(void){return MAXPX;}
static inline float flo(float x){return __builtin_floorf(x);} static inline float sq(float x){return __builtin_sqrtf(x);} static inline float ab(float x){return __builtin_fabsf(x);}
static inline float cosf_(float x){x*=.15915494f;x-=flo(x+.5f);x=.25f-ab(x);float y=x*6.2831853f,q=y*y;return y*(1-q*(.16666667f-q*(.0083333310f-q*(.00019840874f-q*2.7525562e-6f))));}
static inline float sinf_(float x){return cosf_(x-1.5707963f);}
static inline float exp2_(float x){if(x<-120)return 0;if(x>120)x=120;float i=flo(x),f=x-i;union{int i;float f;}u;u.i=((int)i+127)<<23;return u.f*(1+f*(.69314718f+f*(.24022651f+f*(.05550411f+f*(.00961813f+f*.00133336f)))));}
static inline float expf_(float x){return exp2_(x*1.44269504f);}
static inline float logf_(float x){union{float f;int i;}u={x};int e=((u.i>>23)&255)-127;u.i=(u.i&0x7fffff)|0x3f800000;float m=u.f;if(m>1.41421356f){m*=.5f;e++;}float s=(m-1)/(m+1),q=s*s;return e*.69314718f+2*s*(1+q*(.33333333f+q*(.2f+q*(.14285714f+q*.11111f))));}
static inline float powf_(float a,float b){return a<=0?0:expf_(b*logf_(a));}
static float hsh(int x,int y){unsigned n=(unsigned)x*374761393u+(unsigned)y*668265263u;n=(n^(n>>13))*1274126177u;return ((n^(n>>16))&0xffffff)/16777215.f;}
static float ns(float x,float y){float a=flo(x),b=flo(y);int i=a,j=b;float u=x-a,v=y-b;u=u*u*(3-2*u);v=v*v*(3-2*v);return (hsh(i,j)*(1-u)+hsh(i+1,j)*u)*(1-v)+(hsh(i,j+1)*(1-u)+hsh(i+1,j+1)*u)*v;}
static float ss(float a,float b,float x){x=(x-a)/(b-a);x=x<0?0:x>1?1:x;return x*x*(3-2*x);}
static float samp(float x,float z){float a=(x-X0)/(X1-X0)*(NX-1),b=(z-Z0)/(Z1-Z0)*(NZ-1);if(a<0)a=0;if(b<0)b=0;if(a>NX-2)a=NX-2;if(b>NZ-2)b=NZ-2;int i=a,j=b;float u=a-i,v=b-j;return (H[j][i]*(1-u)+H[j][i+1]*u)*(1-v)+(H[j+1][i]*(1-u)+H[j+1][i+1]*u)*v;}
static float sl(int k){if(k<=0||k>=KN-1)return 0;float a=(KY[k]-KY[k-1])/(KX[k]-KX[k-1]),b=(KY[k+1]-KY[k])/(KX[k+1]-KX[k]);if(a*b<=0)return 0;return 2*a*b/(a+b);}
static float en(float t){if(t<=KX[0])return KY[0]+(t-KX[0])*.05f;if(t>=KX[KN-1])return KY[KN-1]-(t-KX[KN-1])*.05f;int i=0;while(KX[i+1]<t)i++;
 float h=KX[i+1]-KX[i],u=(t-KX[i])/h,g=(KY[i+1]-KY[i])/h,m0=sl(i),m1=sl(i+1);if(i==PKI)m0=g*.8f;if(i+1==PKI)m1=g*1.1f;
 return (2*u*u*u-3*u*u+1)*KY[i]+(u*u*u-2*u*u+u)*h*m0+(-2*u*u*u+3*u*u)*KY[i+1]+(u*u*u-u*u)*h*m1;}
// Colours, three floats each: sky top, sky horizon, lit sand, shadow, haze, warm glow, far dunes, page, distant ridges, low sky. Then how fast haze gathers.
static float C_[31]; E(colors) float*colors(void){return C_;}
#define P ((float(*)[3])C_)
#define DK P[7]
#define HZ P[8]
// P_: 0 W px, 1 H px, 2 css width, 3 horizon css y, 4 sun, 5 layers, 6 shade y0, 7 shade y1, 8 shade amount, 9 tilt, 10 stretched sky (css y of the farthest crest, 0 = off), 11 css height
// then per layer, back to front: haze 0..1, spur, drop, n, peak index, n * (x, y)
E(render) int render(void){
 int W=P_[0],HH=P_[1];float cw=P_[2],yh=P_[3]/cw,S=W/cw;int NL=P_[5];float sk0=P_[10];if(W*HH>MAXPX)return 0;
 const float cam=.5f,f=3; float L[3]={-.90f,P_[4],-.20f};{float l=1/sq(L[0]*L[0]+L[1]*L[1]+L[2]*L[2]);for(int k=0;k<3;k++)L[k]*=l;}
 // sky and far dunes
 for(int y=0;y<HH;y++){float fy=(y+.5f)/W,s=yh-fy,g=expf_(-(s<0?0:s)*3.4f),cy=(y+.5f)/S;float g2=expf_(-(sk0-cy>0?sk0-cy:0)/95.f);
  for(int px=0;px<W;px++){float u=(px+.5f)/W-.5f,col[3];
   if(sk0>0){for(int k=0;k<3;k++)col[k]=P[0][k]*(1-g2)+P[9][k]*g2;}
   else{float a=(u+.75f)*1.5f,b=(s-.05f)*2.6f,glow=expf_(-a*a-b*b)*.75f;for(int k=0;k<3;k++)col[k]=P[0][k]*(1-g)+P[1][k]*g+(P[5][k]-P[1][k])*glow;
    if(s<.12f)for(int l=0;l<3;l++){float hh=.012f+.020f*l+.055f*(ns(u*(2.6f+l*.9f)+l*7.7f+2,l*3.1f)-.35f)+.012f*(ns(u*9+l*5,l+.5f)-.5f),e=(hh-s)*W;e=e<0?0:e>1?1:e;if(e<=0)continue;float mix=.24f+.30f*l,sl_=l?.92f+.16f*ns(u*7+l*3.3f,fy*9):1;for(int k=0;k<3;k++)col[k]=col[k]*(1-e)+(P[1][k]*(1-mix)+P[6][k]*mix)*sl_*e;}}
   unsigned char*o=out+4*(y*W+px);float gn=(hsh(px*5+3,y*3+1)-.5f)*.014f;for(int k=0;k<3;k++){float q=col[k]+gn;o[k]=(q<0?0:q>1?1:q)*255+.5f;}o[3]=255;}}
 if(!haveN){haveN=1;for(int j=0;j<NZ;j++){float z=Z0+(Z1-Z0)*j/(NZ-1);for(int i=0;i<NX;i++){float x=X0+(X1-X0)*i/(NX-1);N1[j][i]=.13f+.05f*ns(x*1.7f+7,z*1.3f);float e=(3-z)/2.f;if(e<0)e=0;N2[j][i]=ss(0,.35f,e)*.012f*(ns(x*5+3,z*3.f)-.5f)+ss(0,.3f,e)*.004f*(ns(x*16,z*9)-.5f);}}}
 for(int i=0;i<W;i++){TOP[i]=HH;EC[i][3]=0;}
 float*at[16];{float*q=P_+12;for(int i=0;i<NL&&i<16;i++){at[i]=q;q+=5+2*(int)q[3];}}
 // Front to back, so sand hidden behind a nearer dune is never worked out.
 for(int li=NL-1;li>=0;li--){ float*q=at[li];float hz=*q++,spur=*q++,drop=*q++;KN=*q++;PKI=*q++;for(int i=0;i<KN;i++){KX[i]=*q++;KY[i]=-*q++;} if(KN<2)continue;
  int front=li==NL-1; float off=0; {float top=-1e9f;for(int i=0;i<KN;i++)if(KY[i]>top)top=KY[i]; if(!front)off=0;}
  // Every layer is modelled at the front dune's height, then slid up the picture, so distant ridges keep their shape.
  if(NL>1&&!front){float fr=*(&P_[500]);off=-KY[PKI]-fr;off=off<0?-off:0;}
  #define HV(e) (cam+yh+((e)-off)/cw)
  float xp=KX[PKI]/cw-.5f,h80=HV(KY[PKI]);
  float Hm=0; int j0=front?0:(int)((1.12f-Z0)/(Z1-Z0)*NZ);
  for(int j=j0;j<NZ;j++){float z=Z0+(Z1-Z0)*j/(NZ-1),e=(3-z)/2.f;if(e<0)e=0;float xs=xp+spur*e+.085f*sinf_(e*5.2f)*ss(0,.25f,e),hs=h80-(h80-.30f)*(ss(-.12f,1.12f,e)-ss(-.12f,1.12f,0)),dr=drop*(1-expf_(-e*7)),sh=1+.55f*e,bk=z>3?(z-3)*.55f+(z-3)*(z-3)*.3f:0;
   for(int i=0;i<NX;i++){float x=X0+(X1-X0)*i/(NX-1),d=x-xs,hh=hs+(HV(en(KX[PKI]+d*cw))-h80)*sh-dr,fl=N1[j][i],m=(hh-fl)*10;
    if(m<-20)hh=fl;else if(m<12)hh=fl+.10f*logf_(1+expf_(m)); hh+=N2[j][i]-bk; H[j][i]=hh; if(hh>Hm)Hm=hh;}}
  int opx=off*S; float Zs=front?Z0+.03f:1.15f;
  for(int px=0;px<W;px++){float u=(px+.5f)/W-.5f;int y=HH-1,top=TOP[px],low=top;float ec=EC[px][3]; if(y>top-1+opx)y=top-1+opx; if(ec>0)y=y<top+opx?top+opx:y; if(y>HH-1&&!opx)y=HH-1;
   // skyline first, so mist can be measured from it
   float sky=1e9f;for(float z=2.2f;z<3.2f;z+=.012f){float sy=(yh-(samp(u*z/f,z)-cam)*f/z)*W;if(sy<sky)sky=sy;}
   for(float z=Zs;z<Z1-.02f&&y>=0;z+=.0016f){float x=u*z/f,h=samp(x,z),sy=(yh-(h-cam)*f/z)*W;
    while(y>=0&&y+1.f>sy){ int Y=y-opx;float cov=y+1.f-sy;if(cov>1)cov=1; if(Y<0)break;if(Y>=HH){if(cov<1)break;y--;continue;}
     float cyy=(Y+.5f)/S; if(front&&P_[8]>0&&cyy>P_[11]-3){unsigned char*o=out+4*(Y*W+px);for(int k=0;k<3;k++)o[k]=DK[k]*255;low=Y;y--;continue;}
     float e=.0045f,nx=-(samp(x+e,z)-samp(x-e,z))/(2*e),nz=-(samp(x,z+e)-samp(x,z-e))/(2*e);
     float wx=x+.035f*ns(x*7,z*5),wz=z+.05f*ns(x*4+9,z*4),ph=(wx*.93f+wz*.36f+.012f*ns(x*30,z*22))*600,fade=ss(3.05f,1.0f,z)*.85f+.05f,r=cosf_(ph)*fade*.115f,ph2=(wx*.8f+wz*.5f)*95;r+=cosf_(ph2+4*ns(x*9,z*6))*.035f*fade;
     nx+=r;nz+=r*.38f;float il=1/sq(nx*nx+1+nz*nz),df=(nx*L[0]+L[1]+nz*L[2])*il,sh=1;
     if(df>0)for(int s=1;s<60;s++){float t=.005f*s+.0003f*s*s;if(h+L[1]*t>Hm)break;float a=x+L[0]*t,b=z+L[2]*t;if(a<X0||b<Z0||b>Z1)break;float g=(h+.002f+L[1]*t-samp(a,b))/(t*.05f+.002f);if(g<sh)sh=g;if(sh<=0){sh=0;break;}}
     float lit=df>0&&sh>0?powf_(df,.85f)*sh*1.25f:0,amb=.55f+.45f*il,gr=.94f+.12f*hsh(px*3+1,y*7+5),zz=z*.33333f,fog=1-expf_(-zz*zz*zz*C_[30]);
     float far=hz>0?powf_(hz,.75f)*.66f:0,d=(y+.5f-sky)/S/46;d=d<0?0:d>1?1:d;float mist=NL>1&&!front?d*.34f*(.55f+.45f*hz):0,t=far+mist*(1-far);
     unsigned char*o=out+4*(Y*W+px);for(int k=0;k<3;k++){float c=P[3][k]*amb*(1+.25f*(1-lit))+P[2][k]*lit*gr;c=c*(1-fog)+P[4][k]*fog;c=c*(1-t)+HZ[k]*(.62f+.38f*hz)*t;c=c<0?0:c>1?1:c;c*=255;
      if(Y==top)o[k]=EC[px][k]*ec+c*(1-ec)+.5f; else{if(cov<1)EC[px][k]=c;o[k]=o[k]*(1-cov)+c*cov+.5f;}}
     if(Y==top){if(cov<1)break;y--;continue;}
     if(cov<1){EC[px][3]=cov;low=Y;break;} EC[px][3]=0;low=Y;y--;}
   }
   if(low<top)TOP[px]=low;
  }}
 // valley shadow under the numbers, melting into the page below
 float a=P_[6],b=P_[7],K=P_[8],tl=P_[9],ch=P_[11];
 for(int y=0;y<HH;y++){float cy=(y+.5f)/S;if(cy<a-60&&cy<ch-90)continue;float end=ss(ch-80,ch-2,cy);for(int px=0;px<W;px++){float x=(px+.5f)/W,n=.25f*sinf_(x*6.3f+1)+.25f*sinf_(x*14.1f+2.3f),m=ss(a,b,cy+tl*(x-.5f)+16*n)*K;m=1-(1-m)*(1-end);if(m<=0)continue;unsigned char*o=out+4*(y*W+px);for(int k=0;k<3;k++)o[k]=o[k]*(1-m)+DK[k]*255*m+.5f;}}
 return 1;}

// ---- Cyberpunk: the same curves as a city. Rooftops follow the readings and a neon line marks them exactly.
// Colours here: 0 sky top, 1 horizon, 2 neon A, 3 building, 4 neon B, 5 warm window, 6 haze, 7 page.
typedef struct{float x,w,y,h;int id;}Bld; static Bld B_[11][260]; static int BN[11],TY[11]; static float YL[11][2200],SL[11][2200],HZL[11]; static short BI[11][2200];
E(city) int city(void){
 int W=P_[0],HH=P_[1];float cw=P_[2],S=W/cw,ch=P_[11],G=P_[3];int NL=P_[5];if(W*HH>MAXPX||W>2200)return 0;if(NL>7)NL=7;
 // Rows from back to front: two of faint giants for depth (only behind a single curve), one per curve, then a nearer block below the line.
 float*q=P_+12;int far=NL==1?2:0,NR=far+NL+1;
 for(int l=0;l<NR;l++){int ty=l<far?2:l==NR-1?1:0;TY[l]=ty;float hz=ty==2?(l?.80f:1.f):0;
  if(ty==0){hz=*q++;q+=2;KN=*q++;PKI=*q++;for(int i=0;i<KN;i++){KX[i]=*q++;KY[i]=-*q++;}PKI=-9;}HZL[l]=hz;
  if(ty!=2){for(int px=0;px<W;px++)YL[l][px]=-en((px+.5f)/S);for(int px=0;px<W;px++){int a=px?px-1:0,b=px<W-1?px+1:px;SL[l][px]=(YL[l][b]-YL[l][a])*S/(b-a);}}
  int n=0;float x=-34,k=1-.3f*(ty?0:hz);while(x<cw+10&&n<259){float r=hsh(n*7+l*131,l*17+3),h1=hsh(n*3+1,l+5),w=ty==2?26+58*r*r:ty==1?20+46*r*r:(11+34*r*r*r)*k;Bld*b=&B_[l][n];b->x=x;b->w=w;b->id=n+l*1000;
    float e=-en(x+w*.5f),e0=-en(x+1),e1=-en(x+w-1);if(e0>e)e=e0;if(e1>e)e=e1;
    b->y=ty==2?G*(l?.80f:.72f)-G*.46f*h1*h1:ty==1?e+(G-e)*(.30f+.62f*h1):e+2+(hsh(n,l+31)<.3f?14:5)*h1;
    x+=w+(ty==2?6+30*hsh(n,l+9):ty==1&&hsh(n,l+9)<.35f?14:0);n++;}
  BN[l]=n;int j=0;for(int px=0;px<W;px++){float xx=(px+.5f)/S;while(j<n-1&&B_[l][j+1].x<=xx)j++;BI[l][px]=xx<B_[l][j].x+B_[l][j].w?j:-1;}}
 float*A=P[2],*Bc=P[4],*Wm=P[5],*Hz=P[6]; int gp=G*S;
 for(int y=0;y<HH&&y<=gp;y++){float cy=(y+.5f)/S,v=cy/G,g=v*v*v;
  for(int px=0;px<W;px++){float cx=(px+.5f)/S,c[3],add[3]={0,0,0};
   // smoggy sky, lit from below
   float n=ns(cx*.011f+3,cy*.022f)*.6f+ns(cx*.03f,cy*.05f+9)*.4f,sm=g*(.65f+.7f*n);for(int k=0;k<3;k++)c[k]=P[0][k]*(1-sm)+P[1][k]*sm+(A[k]*(1-cx/cw)+Bc[k]*cx/cw)*.13f*g*ss(.35f,.85f,n);
   int hit=0;
   for(int l=NR-1;l>=0&&!hit;l--){float hz=HZL[l],m=cx/cw,pw=1-.55f*hz;int ty=TY[l];if(ty==0){float d=(cy-YL[l][px])/sq(1+SL[l][px]*SL[l][px]);if(d<0)d=-d;float core=expf_(-d*d/(.9f*.9f))*pw,gl=(expf_(-d*.55f)*.42f+expf_(-d*.13f)*.16f)*pw;
    for(int k=0;k<3;k++){float nc=A[k]*(1-m)+Bc[k]*m;add[k]+=nc*gl+(nc*.35f+.65f)*core;}}
    int bi=BI[l][px];if(bi<0)continue;Bld*b=&B_[l][bi];
    float top=b->y;int id=b->id;
    // a few thin masts with a lamp
    if(cy<top){if(ty==0&&hsh(id,41)<.10f){float mx=b->x+b->w*(.3f+.4f*hsh(id,42)),mh=5+9*hsh(id,43),dx=cx-mx;if(dx<0)dx=-dx;if(cy>top-mh&&dx<.45f){hit=1;for(int k=0;k<3;k++)c[k]=P[3][k]*1.4f;}float ly=cy-(top-mh);float ld=dx*dx+ly*ly;add[0]+=.8f*expf_(-ld*.9f)*pw;add[1]+=.08f*expf_(-ld*.9f);}continue;}
    hit=1; float ux=cx-b->x,uy=cy-top,side=ux>b->w*.72f?.55f:1,tn=.75f+.6f*hsh(id,5),dep=(cy-top)/(G-top+1),mist=ty==1?dep*dep*.10f:ty==2?(l?.62f:.80f)+.2f*dep:dep*dep*(.62f-.1f*hz)+hz*.42f;if(mist>.96f)mist=.96f;if(ty==1){tn*=.55f;}
    float rim=expf_(-uy*.35f)*.22f+ (ux<.8f?.10f:0);
    for(int k=0;k<3;k++){float base=P[3][k]*tn*side+rim*(A[k]*(1-m)+Bc[k]*m)*pw;c[k]=base*(1-mist)+(ty==2?c[k]*.82f:Hz[k]*(.7f+.5f*n))*mist;}
    // windows
    float gw=3.4f+1.4f*hsh(id,11),gh=4.6f+2.f*hsh(id,12);int wx=flo(ux/gw),wy=flo(uy/gh);float fx=ux/gw-wx,fy=uy/gh-wy;float dens=.08f+.34f*hsh(id,13)*hsh(id,15)*1.6f;if(ty==1){gw*=1.35f;gh*=1.3f;wx=flo(ux/gw);wy=flo(uy/gh);fx=ux/gw-wx;fy=uy/gh-wy;dens*=.8f;}if(ty==2)dens*=.35f;int band=hsh(id,16)<.16f;
    if(uy>3&&fx>.24f&&fx<.78f&&fy>.28f&&fy<.76f&&b->w-ux>1){float r=band?hsh(id,wy)*.55f:hsh(wx+id*37,wy*3+7);if(r<dens){float t=hsh(id,14),t2=hsh(wx+id,wy+91),br=(.22f+.78f*t2*t2)*side*(1-.62f*hz)*(ty==2?.30f:.95f);float*C=t<.45f?Wm:t<.72f?Bc:A;if(t2>.9f)C=Wm;for(int k=0;k<3;k++)c[k]+=(C[k]*.8f+.12f)*br;}}
    // upright neon signs
    if(ty!=2&&hsh(id,21)<.15f&&G-top>46&&hz<.7f){float sx=ux-b->w*(.2f+.3f*hsh(id,22)),sy0=8+14*hsh(id,23),sh=22+34*hsh(id,24),dy=uy<sy0?sy0-uy:uy>sy0+sh?uy-sy0-sh:0,ax=sx<0?-sx:sx;float dd=sq(ax*ax+dy*dy);float*C=hsh(id,25)<.5f?A:Bc;float seg=dy==0&&ax<1.5f?(hsh(id,(int)flo((uy-sy0)/4.2f))<.86f&&(uy-sy0)/4.2f-flo((uy-sy0)/4.2f)<.74f?1:.15f):0;for(int k=0;k<3;k++)add[k]+=C[k]*(seg*.95f+expf_(-dd*.32f)*.30f)*(1-hz)+seg*.18f;}
   }
   if(!hit&&v>.55f){}
   // rain
   float rx=cx+cy*.16f;int ri=flo(rx*1.6f);float rr=hsh(ri,5);if(rr<.10f){float ph=cy/(34+50*hsh(ri,6))+hsh(ri,7)*9;float f=ph-flo(ph);if(f>.72f){float a=.055f*(f-.72f)/.28f;for(int k=0;k<3;k++)add[k]+=a*(.6f+.4f*Bc[k]);}}
   unsigned char*o=out+4*(y*W+px);float gn=(hsh(px*5+3,y*3+1)-.5f)*.016f;for(int k=0;k<3;k++){float t=c[k]+gn;t=t<0?0:t;t=1-(1-(t>1?1:t))*(1-(add[k]>1?1:add[k]));o[k]=(t>1?1:t)*255+.5f;}o[3]=255;}}
 // wet street: the city upside down, smeared and rippled
 for(int y=gp+1;y<HH;y++){float cy=(y+.5f)/S,d=cy-G,fd=expf_(-d*.011f)*1.05f;
  for(int px=0;px<W;px++){float cx=(px+.5f)/S,rp=(ns(cx*.05f,cy*.55f)-.5f)*(2+d*.10f)+(ns(cx*.3f,cy*1.7f)-.5f)*1.6f;int X=px+rp*S;X=X<0?0:X>=W?W-1:X;float c[3]={0,0,0},wt=0;
   for(int t=0;t<7;t++){int Y=gp-(int)((d*(.8f+t*.16f)+t*1.5f)*S);if(Y<0)Y=0;unsigned char*s=out+4*(Y*W+X);float w=1;for(int k=0;k<3;k++)c[k]+=s[k]*w;wt+=w;}
   float gloss=.72f+.56f*ns(cx*.02f+5,cy*.09f),e=expf_(-d*.5f)*.10f;unsigned char*o=out+4*(y*W+px);for(int k=0;k<3;k++){float v=c[k]/wt*fd*gloss+P[7][k]*255*.6f+e*Bc[k]*255;o[k]=(v>255?255:v)+.5f;}o[3]=255;}}
 float a=P_[6],b=P_[7],K=P_[8];
 for(int y=0;y<HH;y++){float cy=(y+.5f)/S;if(cy<a&&cy<ch-90)continue;float m=ss(a,b,cy)*K,end=ss(ch-80,ch-2,cy);m=1-(1-m)*(1-end);for(int px=0;px<W;px++){unsigned char*o=out+4*(y*W+px);for(int k=0;k<3;k++)o[k]=o[k]*(1-m)+DK[k]*255*m+.5f;}}
 return 1;}
