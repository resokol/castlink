// Independent test implementation of the public NDI C ABI.
// This is NOT the proprietary NDI runtime and sends no network packets.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

typedef struct { const char *name, *groups; bool video_clock, audio_clock; } Create;
typedef struct { int width, height, fourcc, rate_n, rate_d; float aspect; int format;
    int64_t timecode; const uint8_t *data; int stride; const char *metadata; int64_t timestamp; } Video;
typedef struct { int rate, channels, samples; int64_t timecode; int reference; const int16_t *data; } Audio;
typedef struct { char name[256]; } Sender;
static FILE *log_file(void) {
    const char *path = getenv("CASTLINK_NDI_FIXTURE_LOG");
    return path ? fopen(path,"a") : NULL;
}
bool NDIlib_initialize(void) {
    FILE *f=log_file(); if(f){fputs("init\n",f);fclose(f);}
    return getenv("CASTLINK_NDI_FIXTURE_FAIL_INIT")==NULL;
}
void NDIlib_destroy(void) { FILE *f=log_file();if(f){fputs("destroy\n",f);fclose(f);} }
void *NDIlib_send_create(const Create *c) {
    FILE *f=log_file();if(f){fprintf(f,"create %s %d %d %d\n",c->name,c->groups==NULL,c->video_clock,c->audio_clock);fclose(f);}
    if(strncmp(c->name,"Fail",4)==0)return NULL;
    Sender *s=calloc(1,sizeof(Sender));if(s)snprintf(s->name,sizeof(s->name),"%s",c->name);return s;
}
void NDIlib_send_destroy(void *p) {
    Sender *s=p;FILE *f=log_file();if(f){fprintf(f,"stop %s\n",s->name);fclose(f);}free(s);
}
#ifndef OMIT_VIDEO
void NDIlib_send_send_video_v2(void *p,const Video *v) {
    Sender *s=p;
    if(strncmp(s->name,"Slow",4)==0)usleep(75000);
    FILE *f=log_file();if(!f)return;
    size_t y=(size_t)v->width*v->height;
    fprintf(f,"video %s %d %d %08x %d %d %.5f %d %lld %d %d %lld %u %u %u\n",
        s->name,v->width,v->height,v->fourcc,v->rate_n,v->rate_d,v->aspect,v->format,
        (long long)v->timecode,v->stride,v->metadata==NULL,(long long)v->timestamp,
        v->data[0],v->data[y],v->data[y+y/4]);
    fclose(f);
}
#endif
void NDIlib_util_send_send_audio_interleaved_16s(void *p,const Audio *a) {
    Sender *s=p;FILE *f=log_file();if(!f)return;
    int nonzero=0;for(int i=0;i<a->samples*a->channels;i++)if(a->data[i]>100||a->data[i]<-100){nonzero=1;break;}
    fprintf(f,"audio %s %d %d %d %lld %d %d %d %d\n",s->name,a->rate,a->channels,a->samples,
        (long long)a->timecode,a->reference,a->data[0],a->data[1],nonzero);
    fclose(f);
}
