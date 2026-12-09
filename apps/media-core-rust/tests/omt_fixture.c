// Independently authored C fixture for the public OMT C ABI.
// Does not implement VMX1 or network transport.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef struct {
    int kind;int64_t timestamp;int codec,width,height,stride,flags,rate_n,rate_d;
    float aspect;int color_space,sample_rate,channels,samples_per_channel;
    void *data;int data_length;void *compressed_data;int compressed_length;
    void *metadata;int metadata_length;
} Frame;
typedef struct {char name[1024];} Sender;
static FILE *record(void){const char *path=getenv("CASTLINK_OMT_FIXTURE_LOG");return path?fopen(path,"a"):NULL;}
void *omt_send_create(const char *name,int quality){
    FILE *f=record();if(f){fprintf(f,"create %s %d\n",name,quality);fclose(f);}
    if(!strcmp(name,"FailCreate"))return NULL;
    Sender *s=calloc(1,sizeof(Sender));if(s)snprintf(s->name,sizeof(s->name),"%s",name);return s;
}
void omt_send_destroy(void *handle){
    Sender *s=handle;FILE *f=record();if(f){fprintf(f,"stop %s\n",s->name);fclose(f);}free(s);
}
int omt_send_connections(void *handle){Sender *s=handle;return !strncmp(s->name,"Zero",4)?0:2;}
#ifndef OMIT_SEND
int omt_send(void *handle,Frame *v){
    Sender *s=handle;
    if(!strncmp(s->name,"Slow",4)&&v->kind==2)usleep(75000);
    FILE *f=record();
    if(f){
        if(v->kind==2){
            unsigned char *p=v->data;size_t y=(size_t)v->width*v->height;
            fprintf(f,"video %s %d %d %d %08x %d %d %.5f %d %d %lld %u %u %u %d\n",s->name,
                v->width,v->height,v->stride,v->codec,v->rate_n,v->rate_d,v->aspect,v->color_space,v->data_length,
                (long long)v->timestamp,p[0],p[y],p[y+1],v->flags==0&&v->compressed_data==NULL&&v->metadata==NULL);
        }else if(v->kind==4){
            float *p=v->data;int n=v->samples_per_channel,nonzero=0;
            for(int i=0;i<n*v->channels;i++)if(p[i]>0.001f||p[i]<-0.001f){nonzero=1;break;}
            fprintf(f,"audio %s %d %d %d %08x %d %lld %.6f %.6f %d %d\n",s->name,v->sample_rate,v->channels,n,v->codec,
                v->data_length,(long long)v->timestamp,p[0],p[n],nonzero,v->compressed_data==NULL&&v->metadata==NULL);
        }
        fclose(f);
    }
    if(!strncmp(s->name,"Zero",4))return 0;
    if(!strncmp(s->name,"FailSend",8))return -1;
    return v->data_length;
}
#endif
void omt_shutdown(void){FILE *f=record();if(f){fputs("shutdown\n",f);fclose(f);}}
